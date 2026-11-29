import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  BriefingItemView,
  CheckInSuggestion,
  Commitment,
  Conversation,
  DailyBriefingView,
  MemoryFact,
} from '@nexa/shared-types/renderer'
import { api, events } from '../bridge.js'
import { getCommitmentAttention, sortCommitmentsForToday } from './commitment-ui.js'
import { InlineError, LoadingSkeleton } from './StateBlocks.js'
import {
  BRIEFING_GROUP_LABELS,
  BRIEFING_GROUP_TONES,
  attentionKicker,
  attentionTruncatedNote,
  briefingItemKicker,
  briefingItemOpenLabel,
  briefingScopeNote,
  describeBriefingReason,
  formatAgendaTime,
  briefingSourceNotices,
  formatBriefingDueDate,
  formatBriefingTimestamp,
} from './briefing-ui.js'

const SNOOZE_OPTIONS = [
  { value: 60 as const, label: '1 giờ' },
  { value: 1440 as const, label: '1 ngày' },
  { value: 10080 as const, label: '1 tuần' },
] as const

/** Khớp `ATTENTION_CACHE_TTL_MS` ở main. */
const BRIEFING_AUTO_RELOAD_MS = 15 * 60_000

export function greetingForHour(hour: number): string {
  if (hour < 11) return 'Chào buổi sáng'
  if (hour < 18) return 'Chào buổi chiều'
  return 'Chào buổi tối'
}

export function describeCheckInReason(
  triggerKind: CheckInSuggestion['triggerKind'],
  triggerAt: string,
): string {
  return triggerKind === 'due'
    ? `Đến hạn từ ${formatRelativeDate(triggerAt)}`
    : `Đã tới lúc check-in từ ${formatRelativeDate(triggerAt)}`
}

/**
 * Nhãn ngày hết hạn của một mục bản tin.
 *
 * Tách thành component nhỏ thay vì gọi thẳng trong JSX: nó cần một biến trung gian để không định
 * dạng ngày hai lần, và trả `null` khi mục chưa đặt hạn — im lặng đúng chỗ chứ không hiện nhãn rỗng.
 */
function BriefingDueDate(props: { item: BriefingItemView }): React.JSX.Element | null {
  const due = formatBriefingDueDate(props.item)
  if (due === null) return null
  return <span className="muted small">Hạn {due}</span>
}

export function TodayView(props: {
  conversations: readonly Conversation[]
  /** Cờ BA Workbench: tắt thì không có ngữ cảnh/nút mở hồ sơ. */
  baEnabled: boolean
  /** Vị trí cuộn cần phục hồi khi quay lại từ hồ sơ/cam kết. */
  restoreScrollTop: number | null
  onOpenConversation: (id: string) => void
  onCreateConversation: () => void
  onOpenGoals: () => void
  /** Mở đúng cam kết; `scrollTop` để quay lại đúng chỗ. */
  onOpenCommitment: (commitmentId: string, scrollTop: number) => void
  onOpenCase: (caseId: string, scrollTop: number) => void
  onOpenSettings: () => void
  onError: (error: unknown, fallback: string) => void
}): React.JSX.Element {
  const { onError, baEnabled, restoreScrollTop } = props
  const rootRef = useRef<HTMLElement | null>(null)
  const restoredRef = useRef(false)
  // Response của lần tải bản tin cũ không được ghi đè lần tải mới hơn (D5).
  const briefingSeq = useRef(0)
  const [memories, setMemories] = useState<MemoryFact[]>([])
  const [commitments, setCommitments] = useState<Commitment[]>([])
  const [overviewLoading, setOverviewLoading] = useState(true)
  const [overviewFailed, setOverviewFailed] = useState(false)
  const [checkInsEnabled, setCheckInsEnabled] = useState(false)
  const [checkIns, setCheckIns] = useState<CheckInSuggestion[]>([])
  const [checkInLoading, setCheckInLoading] = useState(true)
  const [checkInFailed, setCheckInFailed] = useState(false)
  const [busyCheckInId, setBusyCheckInId] = useState<string | null>(null)
  const [busyToggle, setBusyToggle] = useState(false)
  const [snoozeMinutesById, setSnoozeMinutesById] = useState<Record<string, 60 | 1440 | 10080>>({})
  const [briefing, setBriefing] = useState<DailyBriefingView | null>(null)
  const [briefingLoading, setBriefingLoading] = useState(true)
  const [briefingFailed, setBriefingFailed] = useState(false)
  const [briefingRefreshing, setBriefingRefreshing] = useState(false)

  const loadOverview = useCallback(async (): Promise<void> => {
    setOverviewLoading(true)
    setOverviewFailed(false)
    try {
      const [memoryResult, commitmentResult] = await Promise.all([
        api.memory.list(false),
        api.commitments.list(false),
      ])
      setMemories(memoryResult)
      setCommitments(commitmentResult)
    } catch (error) {
      setOverviewFailed(true)
      onError(error, 'Không tải được tổng quan hôm nay.')
    } finally {
      setOverviewLoading(false)
    }
  }, [onError])

  const loadCheckIns = useCallback(async (): Promise<void> => {
    setCheckInLoading(true)
    setCheckInFailed(false)
    try {
      const result = await api.checkIns.list()
      setCheckInsEnabled(result.enabled)
      setCheckIns(result.suggestions)
    } catch (error) {
      setCheckInFailed(true)
      onError(error, 'Không tải được check-in hôm nay.')
    } finally {
      setCheckInLoading(false)
    }
  }, [onError])

  /**
   * Bản tin tải riêng khỏi phần tổng quan: nó chờ Redmine, còn cam kết và hội thoại thì không —
   * gộp chung sẽ khiến cả Today đứng hình vì một lời gọi mạng.
   */
  const loadBriefing = useCallback(
    async (refresh = false): Promise<void> => {
      const seq = ++briefingSeq.current
      if (refresh) setBriefingRefreshing(true)
      else setBriefingLoading(true)
      setBriefingFailed(false)
      try {
        const next = refresh ? await api.briefing.refresh() : await api.briefing.get()
        if (seq === briefingSeq.current) setBriefing(next)
      } catch (error) {
        if (seq !== briefingSeq.current) return
        setBriefingFailed(true)
        onError(error, 'Không dựng được bản tin hôm nay.')
      } finally {
        if (seq === briefingSeq.current) {
          setBriefingLoading(false)
          setBriefingRefreshing(false)
        }
      }
    },
    [onError],
  )

  // `baEnabled` đổi thì dựng lại: main thêm/bỏ ngữ cảnh hồ sơ theo cờ mới.
  useEffect(() => {
    void loadOverview()
    void loadCheckIns()
    void loadBriefing()
  }, [loadBriefing, loadCheckIns, loadOverview, baEnabled])

  // Mail/Teams trong cache của main chỉ sống 15 phút; tự hỏi lại để Hôm nay đang mở không cũ đi.
  // Đây là `get`, không phải `refresh`: các nguồn khác vẫn trả từ cache, không tốn lời gọi mạng.
  useEffect(() => {
    const timer = setInterval(() => void loadBriefing(), BRIEFING_AUTO_RELOAD_MS)
    return () => clearInterval(timer)
  }, [loadBriefing])

  // Phục hồi vị trí cuộn MỘT LẦN, sau khi bản tin đã có chiều cao thật.
  useEffect(() => {
    if (restoredRef.current || restoreScrollTop === null || briefingLoading) return
    restoredRef.current = true
    if (rootRef.current !== null) rootRef.current.scrollTop = restoreScrollTop
  }, [briefingLoading, restoreScrollTop])

  const scrollTop = (): number => rootRef.current?.scrollTop ?? 0
  const caseIdByCommitment = new Map(
    commitments.map((commitment) => [commitment.id, commitment.caseId]),
  )

  useEffect(() => events.onCheckInsChanged(() => void loadCheckIns()), [loadCheckIns])

  const active = memories.filter((fact) => fact.status === 'active')
  const goals = sortCommitmentsForToday(commitments).slice(0, 5)
  const internalOnlyCount = active.filter((fact) => fact.sharingPolicy === 'internal_only').length
  const recentConversations = props.conversations.slice(0, 5)
  const pendingCheckIns = checkIns.filter((suggestion) => suggestion.state === 'pending')

  const toggleCheckIns = (enabled: boolean): void => {
    void (async () => {
      setBusyToggle(true)
      try {
        const result = await api.checkIns.setEnabled(enabled)
        setCheckInsEnabled(result.enabled)
        setCheckIns(result.suggestions)
      } catch (error) {
        onError(error, enabled ? 'Không bật được nhắc việc.' : 'Không tắt được nhắc việc.')
      } finally {
        setBusyToggle(false)
      }
    })()
  }

  const respondToCheckIn = (
    suggestion: CheckInSuggestion,
    action: 'acted' | 'snoozed' | 'dismissed' | 'muted',
  ): void => {
    void (async () => {
      setBusyCheckInId(suggestion.id)
      try {
        await api.checkIns.respond(
          suggestion.id,
          action,
          action === 'snoozed' ? (snoozeMinutesById[suggestion.id] ?? 60) : undefined,
        )
        await loadCheckIns()
        if (action === 'acted') {
          if (suggestion.sourceConversationId !== null)
            props.onOpenConversation(suggestion.sourceConversationId)
          else props.onOpenGoals()
        }
      } catch (error) {
        onError(error, 'Không cập nhật được trạng thái check-in.')
      } finally {
        setBusyCheckInId(null)
      }
    })()
  }

  return (
    <section ref={rootRef} className="today" aria-labelledby="today-title">
      <header className="today-hero">
        <div>
          <p className="today-eyebrow">{greetingForHour(new Date().getHours())}</p>
          <h1 id="today-title">Mình tiếp tục việc gì hôm nay?</h1>
          <p className="muted">
            Nexa giữ context bạn đã xác nhận và đưa những cam kết cần chú ý lên trước.
          </p>
        </div>
        <button type="button" className="btn btn-primary" onClick={props.onCreateConversation}>
          Bắt đầu một việc mới
        </button>
      </header>

      <section className="today-card today-briefing" aria-labelledby="today-briefing-title">
        <div className="today-card-head">
          <div>
            <p className="today-kicker">Bản tin hôm nay</p>
            <h2 id="today-briefing-title">Việc cần làm</h2>
          </div>
          <div className="today-card-tools">
            {briefing !== null && briefing.enabled && (
              <span className="muted small">
                Lấy lúc {formatBriefingTimestamp(briefing.generatedAt)}
              </span>
            )}
            <button
              type="button"
              className="btn btn-small"
              disabled={briefingLoading || briefingRefreshing}
              onClick={() => void loadBriefing(true)}
            >
              {briefingRefreshing ? 'Đang làm mới…' : 'Làm mới'}
            </button>
          </div>
        </div>

        {/* Phạm vi nguồn nói thẳng: im lặng ở đây sẽ khiến người dùng tưởng bản tin đã bao gồm
            lịch họp trong khi nguồn lịch đang hỏng hoặc chưa kết nối. */}
        <p className="muted small">{briefingScopeNote(briefing?.sources ?? [])}</p>

        {briefingLoading ? (
          <LoadingSkeleton label="Đang dựng bản tin…" rows={4} />
        ) : briefingFailed || briefing === null ? (
          <InlineError
            title="Không dựng được bản tin hôm nay."
            onRetry={() => void loadBriefing()}
          />
        ) : !briefing.enabled ? (
          <div className="today-empty">
            <p>Bản tin đang tắt trong Cài đặt.</p>
            <button type="button" className="btn" onClick={props.onOpenSettings}>
              Mở Cài đặt
            </button>
          </div>
        ) : (
          <>
            {briefing.summary.status === 'ok' && briefing.summary.text !== null && (
              <p className="today-briefing-summary">{briefing.summary.text}</p>
            )}

            {briefingSourceNotices(briefing.sources).map(({ key, source, status, notice }) => {
              return (
                <div
                  key={key}
                  className={`today-briefing-notice notice-${notice.tone}`}
                  role={notice.tone === 'warning' ? 'alert' : undefined}
                >
                  <span>{notice.message}</span>
                  {notice.canRetry && (
                    <button
                      type="button"
                      className="btn btn-small"
                      disabled={briefingRefreshing}
                      onClick={() => void loadBriefing(true)}
                    >
                      Thử lại
                    </button>
                  )}
                  {status === 'not_configured' && source === 'redmine' && (
                    <button type="button" className="link" onClick={props.onOpenSettings}>
                      Kết nối Redmine
                    </button>
                  )}
                  {(status === 'not_configured' || status === 'unauthenticated') &&
                    source !== 'redmine' &&
                    source !== 'commitment' && (
                      <button type="button" className="link" onClick={props.onOpenSettings}>
                        Mở Cài đặt kết nối
                      </button>
                    )}
                </div>
              )
            })}

            {briefing.agenda.length > 0 && (
              <div className="today-briefing-group">
                <div className="today-briefing-group-head">
                  <h3>Lịch họp hôm nay</h3>
                  <span className="today-count">{String(briefing.agenda.length)}</span>
                </div>
                <ul className="today-briefing-list" aria-label="Lịch họp hôm nay">
                  {briefing.agenda.map((event) => (
                    <li key={event.id} className="today-briefing-item">
                      <span className="today-briefing-copy">
                        <span className="muted small">{formatAgendaTime(event)}</span>
                        <strong>{event.subject}</strong>
                        {event.location !== null && (
                          <span className="muted small">{event.location}</span>
                        )}
                      </span>
                      {event.online && (
                        <span className="today-briefing-meta">
                          <span className="tag">Teams</span>
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {briefing.attention.length > 0 && (
              <div className="today-briefing-group">
                <div className="today-briefing-group-head">
                  <h3>Cần chú ý</h3>
                  <span className="today-count">{String(briefing.attention.length)}</span>
                </div>
                <ul className="today-briefing-list" aria-label="Mail và chat cần chú ý">
                  {briefing.attention.map((item) => (
                    <li key={item.id} className="today-briefing-item">
                      <span className="today-briefing-copy">
                        <span className="muted small">{attentionKicker(item)}</span>
                        <strong>{item.title}</strong>
                      </span>
                      <span className="today-briefing-meta">
                        {item.at !== null && (
                          <span className="muted small">{formatBriefingTimestamp(item.at)}</span>
                        )}
                        {item.url !== null && (
                          <a className="link" href={item.url} target="_blank" rel="noreferrer">
                            {item.source === 'mail' ? 'Mở trong Outlook' : 'Mở trong Teams'}
                          </a>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
                {(['mail', 'teams'] as const).map((name) => {
                  const note = attentionTruncatedNote(
                    briefing.sources.find((s) => s.source === name),
                  )
                  return note === null ? null : (
                    <p key={name} className="muted small">
                      {note}
                    </p>
                  )
                })}
              </div>
            )}

            {briefing.totalItems === 0 ? (
              <div className="today-empty">
                <p>Không có việc nào đến hạn theo các nguồn đã kết nối.</p>
                <button type="button" className="btn" onClick={props.onOpenGoals}>
                  Xem cam kết
                </button>
              </div>
            ) : (
              briefing.groups
                .filter((group) => group.items.length > 0)
                .map((group) => (
                  <div key={group.group} className="today-briefing-group">
                    <div className="today-briefing-group-head">
                      <h3>{BRIEFING_GROUP_LABELS[group.group]}</h3>
                      <span className="today-count">{String(group.items.length)}</span>
                    </div>
                    <ul
                      className="today-briefing-list"
                      aria-label={BRIEFING_GROUP_LABELS[group.group]}
                    >
                      {group.items.map((item) => (
                        <li key={item.id} className="today-briefing-item">
                          <span className="today-briefing-copy">
                            <span className="muted small">{briefingItemKicker(item)}</span>
                            <strong>{item.title}</strong>
                            <span className="muted small">
                              {item.detail ?? 'Chưa có bước tiếp theo'}
                            </span>
                          </span>
                          <span className="today-briefing-meta">
                            <span
                              className={`commitment-attention attention-${BRIEFING_GROUP_TONES[group.group]}`}
                            >
                              {describeBriefingReason(item.reason)}
                            </span>
                            <BriefingDueDate item={item} />
                            {item.source === 'commitment' && item.commitmentId !== null ? (
                              <>
                                <button
                                  type="button"
                                  className="link"
                                  onClick={() =>
                                    props.onOpenCommitment(item.commitmentId as string, scrollTop())
                                  }
                                >
                                  Mở cam kết
                                </button>
                                {baEnabled && item.case !== null && (
                                  <BriefingCaseLink
                                    item={item}
                                    retrying={briefingRefreshing}
                                    onOpen={(caseId) => props.onOpenCase(caseId, scrollTop())}
                                    onRetry={() => void loadBriefing()}
                                  />
                                )}
                              </>
                            ) : (
                              item.url !== null && (
                                <a
                                  className="link"
                                  href={item.url}
                                  target="_blank"
                                  rel="noreferrer"
                                >
                                  {briefingItemOpenLabel(item)}
                                </a>
                              )
                            )}
                          </span>
                        </li>
                      ))}
                    </ul>
                    {group.truncatedCount > 0 && (
                      <p className="muted small">
                        Còn {String(group.truncatedCount)} việc nữa trong nhóm này chưa hiển thị.
                      </p>
                    )}
                  </div>
                ))
            )}
          </>
        )}
      </section>

      <div className="today-grid">
        <section className="today-card today-card-wide" aria-labelledby="today-continue-title">
          <div className="today-card-head">
            <div>
              <p className="today-kicker">Tiếp tục</p>
              <h2 id="today-continue-title">Hội thoại gần đây</h2>
            </div>
          </div>
          {recentConversations.length === 0 ? (
            <div className="today-empty">
              <p>Chưa có mạch công việc nào đang chờ.</p>
              <button type="button" className="btn" onClick={props.onCreateConversation}>
                Tạo hội thoại đầu tiên
              </button>
            </div>
          ) : (
            <ul className="today-list" aria-label="Hội thoại gần đây">
              {recentConversations.map((conversation) => (
                <li key={conversation.id}>
                  <button
                    type="button"
                    className="today-row"
                    onClick={() => props.onOpenConversation(conversation.id)}
                  >
                    <span>
                      <strong>{conversation.title}</strong>
                      <span className="muted small">
                        {String(conversation.messageCount)} tin nhắn ·{' '}
                        {formatRelativeDate(conversation.updatedAt)}
                      </span>
                    </span>
                    <span aria-hidden="true">→</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="today-card today-card-wide" aria-labelledby="today-checkins-title">
          <div className="today-card-head">
            <div>
              <p className="today-kicker">Nhắc việc chủ động</p>
              <h2 id="today-checkins-title">Cần check-in</h2>
            </div>
            <div className="today-card-tools">
              <span className="today-count">
                {checkInsEnabled ? String(pendingCheckIns.length) : 'Tắt'}
              </span>
              {checkInsEnabled && !checkInLoading && !checkInFailed && (
                <button
                  type="button"
                  className="btn btn-small"
                  disabled={busyToggle}
                  onClick={() => toggleCheckIns(false)}
                >
                  {busyToggle ? 'Đang tắt…' : 'Tắt nhắc việc'}
                </button>
              )}
            </div>
          </div>
          <p className="muted small">
            Chỉ nhắc khi Nexa đang mở — kể cả khi cửa sổ đang ẩn xuống khay hệ thống. Đóng Nexa là
            dừng hẳn: không có tiến trình nền nào nhắc thay. Thông báo hệ thống là tuỳ chọn riêng
            trong Cài đặt và mặc định tắt.
          </p>
          {checkInLoading ? (
            <LoadingSkeleton label="Đang tải check-in…" rows={2} />
          ) : checkInFailed ? (
            <InlineError
              title="Không tải được danh sách check-in."
              onRetry={() => void loadCheckIns()}
            />
          ) : !checkInsEnabled ? (
            <div className="today-empty">
              <p>
                Nexa đang không nhắc việc chủ động. Bật nhắc việc để màn Hôm nay hiện các check-in
                đến hạn.
              </p>
              <div className="actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busyToggle}
                  onClick={() => toggleCheckIns(true)}
                >
                  {busyToggle ? 'Đang bật…' : 'Bật nhắc việc'}
                </button>
                <button type="button" className="btn" onClick={props.onOpenGoals}>
                  Xem cam kết
                </button>
              </div>
            </div>
          ) : pendingCheckIns.length === 0 ? (
            <div className="today-empty">
              <p>Chưa có check-in nào cần chú ý ngay lúc này.</p>
              <div className="actions">
                <button type="button" className="btn" onClick={props.onOpenGoals}>
                  Mở Mục tiêu
                </button>
              </div>
            </div>
          ) : (
            <ul className="today-checkins" aria-label="Check-in cần chú ý">
              {pendingCheckIns.map((suggestion) => {
                const busy = busyCheckInId === suggestion.id
                const linkedCaseId = baEnabled
                  ? (caseIdByCommitment.get(suggestion.commitmentId) ?? null)
                  : null
                const selectedSnooze = snoozeMinutesById[suggestion.id] ?? 60
                return (
                  <li key={suggestion.id} className="today-checkin-item">
                    <div className="today-checkin-copy">
                      <div className="goal-tags">
                        <span className="commitment-attention attention-soon">
                          {suggestion.triggerKind === 'due' ? 'Đến hạn' : 'Check-in'}
                        </span>
                      </div>
                      <strong>{suggestion.title}</strong>
                      <p className="muted small">
                        {describeCheckInReason(suggestion.triggerKind, suggestion.triggerAt)}
                      </p>
                      <p className="today-checkin-next">
                        {suggestion.nextAction ?? 'Chưa có bước tiếp theo cho cam kết này.'}
                      </p>
                    </div>
                    <div className="today-checkin-actions">
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={busy}
                        onClick={() => respondToCheckIn(suggestion, 'acted')}
                      >
                        {busy ? 'Đang cập nhật…' : 'Thực hiện'}
                      </button>
                      <div className="today-snooze-row">
                        <label className="field">
                          <span>Nhắc lại sau</span>
                          <select
                            className="input"
                            value={selectedSnooze}
                            disabled={busy}
                            onChange={(event) =>
                              setSnoozeMinutesById((current) => ({
                                ...current,
                                [suggestion.id]: Number(event.target.value) as 60 | 1440 | 10080,
                              }))
                            }
                          >
                            {SNOOZE_OPTIONS.map((option) => (
                              <option key={option.value} value={option.value}>
                                {option.label}
                              </option>
                            ))}
                          </select>
                        </label>
                        <button
                          type="button"
                          className="btn"
                          disabled={busy}
                          onClick={() => respondToCheckIn(suggestion, 'snoozed')}
                        >
                          Nhắc lại sau
                        </button>
                      </div>
                      <div className="today-inline-actions">
                        {linkedCaseId !== null && (
                          // Chỉ điều hướng: không phản hồi check-in, không đổi cam kết.
                          <button
                            type="button"
                            className="btn"
                            disabled={busy}
                            onClick={() => props.onOpenCase(linkedCaseId, scrollTop())}
                          >
                            Mở hồ sơ liên quan
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn"
                          disabled={busy}
                          onClick={() => respondToCheckIn(suggestion, 'dismissed')}
                        >
                          Bỏ qua
                        </button>
                        <button
                          type="button"
                          className="btn"
                          disabled={busy}
                          onClick={() => respondToCheckIn(suggestion, 'muted')}
                        >
                          Không nhắc việc này nữa
                        </button>
                      </div>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </section>

        <section className="today-card" aria-labelledby="today-goals-title">
          <div className="today-card-head">
            <div>
              <p className="today-kicker">Đang theo</p>
              <h2 id="today-goals-title">Mục tiêu</h2>
            </div>
            <span className="today-count">{String(goals.length)}</span>
          </div>
          {overviewLoading ? (
            <LoadingSkeleton label="Đang tải mục tiêu…" rows={3} />
          ) : overviewFailed ? (
            <InlineError title="Không tải được mục tiêu." onRetry={() => void loadOverview()} />
          ) : goals.length === 0 ? (
            <div className="today-empty">
              <p>Chưa có cam kết nào đang được theo dõi.</p>
              <button type="button" className="link" onClick={props.onOpenGoals}>
                Tạo cam kết đầu tiên
              </button>
            </div>
          ) : (
            <ul className="today-goals" aria-label="Cam kết cần chú ý">
              {goals.map((goal) => {
                const attention = getCommitmentAttention(goal)
                return (
                  <li key={goal.id}>
                    <button
                      type="button"
                      className="today-goal-row"
                      onClick={() => props.onOpenCommitment(goal.id, scrollTop())}
                    >
                      <span>
                        <strong>{goal.title}</strong>
                        <span className="muted small">
                          {goal.nextAction === null ? 'Chưa đặt bước tiếp theo' : goal.nextAction}
                        </span>
                      </span>
                      <span className={`commitment-attention attention-${attention.tone}`}>
                        {attention.label}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </section>

        <section className="today-card" aria-labelledby="today-trust-title">
          <div className="today-card-head">
            <div>
              <p className="today-kicker">Ranh giới rõ ràng</p>
              <h2 id="today-trust-title">Nexa đang nhớ</h2>
            </div>
            <span className="today-count">
              {overviewLoading || overviewFailed ? '…' : String(active.length)}
            </span>
          </div>
          <dl className="today-facts">
            <div>
              <dt>Chỉ dùng nội bộ</dt>
              <dd>{overviewLoading || overviewFailed ? '—' : String(internalOnlyCount)}</dd>
            </div>
            <div>
              <dt>Cho phép provider ngoài</dt>
              <dd>
                {overviewLoading || overviewFailed
                  ? '—'
                  : String(active.length - internalOnlyCount)}
              </dd>
            </div>
          </dl>
          <p className="muted small">
            Nexa không tự lưu ghi nhớ, không tự tạo cam kết và chưa chạy tác vụ nền thay bạn. Mọi
            hành động thay đổi dữ liệu vẫn chờ bạn xác nhận.
          </p>
          <button type="button" className="btn" onClick={props.onOpenSettings}>
            Quản lý Nexa nhớ
          </button>
        </section>
      </div>
    </section>
  )
}

/**
 * Ngữ cảnh hồ sơ của một mục cam kết. Lỗi metadata KHÔNG phải "đã xoá": nói rõ và cho thử lại.
 */
function BriefingCaseLink(props: {
  item: BriefingItemView
  retrying: boolean
  onOpen: (caseId: string) => void
  onRetry: () => void
}): React.JSX.Element | null {
  const linked = props.item.case
  if (linked === null) return null
  if (linked.status === 'unavailable') {
    return (
      <span className="muted small">
        Chưa tải được ngữ cảnh hồ sơ.{' '}
        <button type="button" className="link" disabled={props.retrying} onClick={props.onRetry}>
          Thử lại
        </button>
      </span>
    )
  }
  return (
    <button type="button" className="link" onClick={() => props.onOpen(linked.id)}>
      Mở hồ sơ “{linked.title}”
    </button>
  )
}

function formatRelativeDate(iso: string): string {
  const date = new Date(iso)
  const now = new Date()
  if (date.toDateString() === now.toDateString()) {
    return `hôm nay lúc ${date.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`
  }
  return date.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' })
}
