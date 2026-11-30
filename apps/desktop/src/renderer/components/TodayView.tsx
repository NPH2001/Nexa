import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  CheckInSuggestion,
  Commitment,
  Conversation,
  DailyBriefingView,
  MemoryFact,
} from '@nexa/shared-types/renderer'
import { api, events } from '../bridge.js'
import { getCommitmentAttention, sortCommitmentsForToday } from './commitment-ui.js'
import { InlineError, LoadingSkeleton } from './StateBlocks.js'
import { CheckInItem, type SnoozeMinutes } from './CheckInItem.js'
import { StartupTaskCards } from './StartupTaskCards.js'
import { checkInPlacement, formatRelativeDate, greetingForHour } from './today-ui.js'
import { BriefingBoard } from './BriefingBoard.js'

const CHECK_IN_LIFECYCLE_NOTE =
  'Chỉ nhắc khi Nexa đang mở — kể cả khi cửa sổ đang ẩn xuống khay hệ thống. Đóng Nexa là dừng hẳn: không có tiến trình nền nào nhắc thay. Thông báo hệ thống là tuỳ chọn riêng trong Cài đặt và mặc định tắt.'

/** Khớp `ATTENTION_CACHE_TTL_MS` ở main. */
const BRIEFING_AUTO_RELOAD_MS = 15 * 60_000

export function TodayView(props: {
  conversations: readonly Conversation[]
  /** Cờ BA Workbench: tắt thì không có ngữ cảnh/nút mở hồ sơ. */
  baEnabled: boolean
  /** Cờ `features.startupTasks`: tắt thì không có thẻ công việc tự động. */
  startupTasksEnabled: boolean
  /** Vị trí cuộn cần phục hồi khi quay lại từ hồ sơ/cam kết. */
  restoreScrollTop: number | null
  onOpenConversation: (id: string) => void
  /** Hội thoại vừa được main tạo (Hỏi tiếp): App phải nạp lại danh sách trước khi mở. */
  onOpenNewConversation: (id: string) => void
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
  const placement = checkInPlacement({
    loading: checkInLoading,
    failed: checkInFailed,
    enabled: checkInsEnabled,
    pendingCount: pendingCheckIns.length,
  })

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
    minutes?: SnoozeMinutes,
  ): void => {
    void (async () => {
      setBusyCheckInId(suggestion.id)
      try {
        await api.checkIns.respond(
          suggestion.id,
          action,
          action === 'snoozed' ? (minutes ?? 60) : undefined,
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

      {placement === 'top' && (
        <section className="today-card" aria-labelledby="today-checkins-title">
          <div className="today-card-head">
            <div>
              <p className="today-kicker">Nhắc việc</p>
              <h2 id="today-checkins-title">Cần check-in</h2>
            </div>
            {!checkInFailed && (
              <div className="today-card-tools">
                <span className="today-count">{String(pendingCheckIns.length)}</span>
                <button
                  type="button"
                  className="btn btn-small"
                  disabled={busyToggle}
                  onClick={() => toggleCheckIns(false)}
                >
                  {busyToggle ? 'Đang tắt…' : 'Tắt nhắc việc'}
                </button>
              </div>
            )}
          </div>
          {checkInFailed ? (
            <InlineError
              title="Không tải được danh sách check-in."
              onRetry={() => void loadCheckIns()}
            />
          ) : (
            <ul className="today-checkins" aria-label="Check-in cần chú ý">
              {pendingCheckIns.map((suggestion) => (
                <CheckInItem
                  key={suggestion.id}
                  suggestion={suggestion}
                  busy={busyCheckInId === suggestion.id}
                  linkedCaseId={
                    baEnabled ? (caseIdByCommitment.get(suggestion.commitmentId) ?? null) : null
                  }
                  onRespond={(action, minutes) => respondToCheckIn(suggestion, action, minutes)}
                  onOpenCase={(caseId) => props.onOpenCase(caseId, scrollTop())}
                />
              ))}
            </ul>
          )}
          <p className="muted small">{CHECK_IN_LIFECYCLE_NOTE}</p>
        </section>
      )}

      <BriefingBoard
        briefing={briefing}
        loading={briefingLoading}
        failed={briefingFailed}
        refreshing={briefingRefreshing}
        baEnabled={baEnabled}
        onReload={() => void loadBriefing()}
        onRefresh={() => void loadBriefing(true)}
        onOpenSettings={props.onOpenSettings}
        onOpenGoals={props.onOpenGoals}
        onOpenCommitment={(commitmentId) => props.onOpenCommitment(commitmentId, scrollTop())}
        onOpenCase={(caseId) => props.onOpenCase(caseId, scrollTop())}
      />

      {props.startupTasksEnabled && (
        <StartupTaskCards onOpenNewConversation={props.onOpenNewConversation} onError={onError} />
      )}

      <div className="today-grid">
        {recentConversations.length > 0 && (
          <section className="today-card today-card-wide" aria-labelledby="today-continue-title">
            <div className="today-card-head">
              <div>
                <p className="today-kicker">Tiếp tục</p>
                <h2 id="today-continue-title">Hội thoại gần đây</h2>
              </div>
            </div>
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
          </section>
        )}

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

      {placement === 'compact' && (
        <section className="today-checkin-compact" aria-labelledby="today-checkins-compact-title">
          <h2 id="today-checkins-compact-title">Nhắc việc</h2>
          {checkInLoading ? (
            <LoadingSkeleton label="Đang tải check-in…" rows={1} />
          ) : (
            <>
              <p>
                {checkInsEnabled
                  ? 'Chưa có check-in nào cần chú ý ngay lúc này.'
                  : 'Nexa đang không nhắc việc chủ động.'}
              </p>
              <p className="muted small">{CHECK_IN_LIFECYCLE_NOTE}</p>
              <div className="actions">
                {checkInsEnabled ? (
                  <>
                    <button type="button" className="btn btn-small" onClick={props.onOpenGoals}>
                      Mở Mục tiêu
                    </button>
                    <button
                      type="button"
                      className="btn btn-small"
                      disabled={busyToggle}
                      onClick={() => toggleCheckIns(false)}
                    >
                      {busyToggle ? 'Đang tắt…' : 'Tắt nhắc việc'}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="btn btn-small"
                    disabled={busyToggle}
                    onClick={() => toggleCheckIns(true)}
                  >
                    {busyToggle ? 'Đang bật…' : 'Bật nhắc việc'}
                  </button>
                )}
              </div>
            </>
          )}
        </section>
      )}
    </section>
  )
}
