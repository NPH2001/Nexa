import type {
  BriefingItemView,
  BriefingSourceStateView,
  DailyBriefingView,
} from '@nexa/shared-types/renderer'
import { InlineError, LoadingSkeleton } from './StateBlocks.js'
import { UiIcon, type UiIconName } from './UiIcon.js'
import {
  BRIEFING_GROUP_LABELS,
  BRIEFING_GROUP_TONES,
  BRIEFING_SYSTEM_LABELS,
  attentionKicker,
  attentionTruncatedNote,
  briefingItemOpenLabel,
  briefingItemReference,
  briefingScopeNote,
  briefingSourceNotices,
  briefingSystemHeadline,
  briefingSystemStatus,
  briefingSystems,
  briefingTruncationNotes,
  describeBriefingReason,
  formatAgendaTime,
  formatBriefingDueDate,
  formatBriefingTimestamp,
  isBriefingSourceBroken,
  partitionBriefingNotices,
  unconfiguredSummary,
  type BriefingSourceNoticeRow,
  type BriefingSystem,
  type BriefingSystemView,
} from './briefing-ui.js'

const SYSTEM_ICONS: Readonly<Record<BriefingSystem, UiIconName>> = {
  m365: 'calendar',
  commitment: 'target',
  redmine: 'layers',
  sdp: 'ticket',
}

const systemAnchor = (system: BriefingSystem): string => `briefing-system-${system}`

export interface BriefingBoardProps {
  readonly briefing: DailyBriefingView | null
  readonly loading: boolean
  readonly failed: boolean
  readonly refreshing: boolean
  /** Cờ BA Workbench: tắt thì không có nút mở hồ sơ. */
  readonly baEnabled: boolean
  readonly onReload: () => void
  readonly onRefresh: () => void
  readonly onOpenSettings: () => void
  readonly onOpenGoals: () => void
  readonly onOpenCommitment: (commitmentId: string) => void
  readonly onOpenCase: (caseId: string) => void
}

/**
 * Bản tin hôm nay, chia theo hệ thống (openspec `add-daily-briefing`, bố cục theo hệ thống).
 *
 * Hàng tổng quan cho biết mỗi hệ thống đang có bao nhiêu việc và có chạy được không; bên dưới mỗi
 * hệ thống một khu riêng, trong khu vẫn giữ bốn nhóm độ gấp và thứ tự main đã chốt. Hệ thống chưa
 * kết nối không có khu — chỉ có ô tổng quan và dòng gom ở cuối, để "chưa kết nối" không đứng chắn
 * trước việc thật.
 */
export function BriefingBoard(props: BriefingBoardProps): React.JSX.Element {
  const { briefing } = props
  return (
    <section className="briefing" aria-labelledby="today-briefing-title">
      <div className="briefing-head">
        <div>
          <p className="today-kicker">Bản tin hôm nay</p>
          <h2 id="today-briefing-title">Việc cần làm</h2>
          {/* Phạm vi nguồn nói thẳng: im lặng ở đây sẽ khiến người dùng tưởng bản tin đã bao gồm
              lịch họp trong khi nguồn lịch đang hỏng hoặc chưa kết nối. */}
          <p className="muted small">{briefingScopeNote(briefing?.sources ?? [])}</p>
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
            disabled={props.loading || props.refreshing}
            onClick={props.onRefresh}
          >
            {props.refreshing ? 'Đang làm mới…' : 'Làm mới'}
          </button>
        </div>
      </div>

      {props.loading ? (
        <div className="briefing-panel">
          <LoadingSkeleton label="Đang dựng bản tin…" rows={4} />
        </div>
      ) : props.failed || briefing === null ? (
        <div className="briefing-panel">
          <InlineError title="Không dựng được bản tin hôm nay." onRetry={props.onReload} />
        </div>
      ) : !briefing.enabled ? (
        <div className="briefing-panel today-empty">
          <p>Bản tin đang tắt trong Cài đặt.</p>
          <button type="button" className="btn" onClick={props.onOpenSettings}>
            Mở Cài đặt
          </button>
        </div>
      ) : (
        <BriefingContent {...props} briefing={briefing} />
      )}
    </section>
  )
}

function BriefingContent(props: BriefingBoardProps & { briefing: DailyBriefingView }) {
  const { briefing } = props
  const systems = briefingSystems(briefing)
  const shown = systems.filter((view) => view.state !== 'not_configured')
  const unconfiguredNote = unconfiguredSummary(
    partitionBriefingNotices(briefingSourceNotices(briefing.sources)).unconfigured,
  )
  const truncation = briefingTruncationNotes(briefing)

  return (
    <>
      <ul className="briefing-overview" aria-label="Tổng quan theo hệ thống">
        {systems.map((view) => (
          <li key={view.system}>
            <SystemTile view={view} onOpenSettings={props.onOpenSettings} />
          </li>
        ))}
      </ul>

      {briefing.summary.status === 'ok' && briefing.summary.text !== null && (
        <p className="today-briefing-summary">{briefing.summary.text}</p>
      )}

      {shown.map((view) =>
        view.system === 'm365' ? (
          <M365Section key={view.system} view={view} {...props} />
        ) : (
          <WorkSection key={view.system} view={view} {...props} />
        ),
      )}

      {truncation.map((note) => (
        <p key={note} className="muted small">
          {note}
        </p>
      ))}

      {unconfiguredNote !== null && (
        <p className="today-briefing-setup muted small">
          <span>{unconfiguredNote}</span>
          <button type="button" className="link" onClick={props.onOpenSettings}>
            Thiết lập kết nối
          </button>
        </p>
      )}
    </>
  )
}

function SystemTile(props: { view: BriefingSystemView; onOpenSettings: () => void }) {
  const { view } = props
  const label = BRIEFING_SYSTEM_LABELS[view.system]
  const status = briefingSystemStatus(view)
  const unconfigured = view.state === 'not_configured'
  const open = (): void => {
    if (unconfigured) {
      props.onOpenSettings()
      return
    }
    document.getElementById(systemAnchor(view.system))?.scrollIntoView({ block: 'start' })
  }
  return (
    <button
      type="button"
      className={`briefing-tile system-${view.system}${unconfigured ? ' is-unconfigured' : ''}`}
      aria-label={`${label.name}: ${briefingSystemHeadline(view)}, ${status.text}`}
      onClick={open}
    >
      <span className="briefing-system-icon">
        <UiIcon name={SYSTEM_ICONS[view.system]} size={18} />
      </span>
      <span className="briefing-tile-copy">
        <span className="briefing-tile-name">{label.name}</span>
        <strong className="briefing-tile-value">{briefingSystemHeadline(view)}</strong>
        <span className={`briefing-status tone-${status.tone}`}>{status.text}</span>
      </span>
    </button>
  )
}

/** Khung chung của một hệ thống: tiêu đề có màu nhận diện, số lượng, rồi dòng báo lỗi của nó. */
function SystemSection(props: {
  view: BriefingSystemView
  count: number
  refreshing: boolean
  onRefresh: () => void
  onOpenSettings: () => void
  children: React.ReactNode
}) {
  const { view } = props
  const label = BRIEFING_SYSTEM_LABELS[view.system]
  const titleId = `${systemAnchor(view.system)}-title`
  return (
    <section
      id={systemAnchor(view.system)}
      className={`briefing-panel briefing-system system-${view.system}`}
      aria-labelledby={titleId}
    >
      <header className="briefing-system-head">
        <span className="briefing-system-icon">
          <UiIcon name={SYSTEM_ICONS[view.system]} size={20} />
        </span>
        <div className="briefing-system-title">
          <h3 id={titleId}>{label.name}</h3>
          <p className="muted small">{label.description}</p>
        </div>
        <span className="today-count" aria-label={`${String(props.count)} mục`}>
          {String(props.count)}
        </span>
      </header>
      {view.problems.map((row) => (
        <SourceProblem
          key={row.key}
          row={row}
          refreshing={props.refreshing}
          onRefresh={props.onRefresh}
          onOpenSettings={props.onOpenSettings}
        />
      ))}
      {props.children}
    </section>
  )
}

function SourceProblem(props: {
  row: BriefingSourceNoticeRow
  refreshing: boolean
  onRefresh: () => void
  onOpenSettings: () => void
}) {
  const { notice, status, source } = props.row
  return (
    <div
      className={`today-briefing-notice notice-${notice.tone}`}
      role={notice.tone === 'warning' ? 'alert' : undefined}
    >
      <span>{notice.message}</span>
      {notice.canRetry && (
        <button
          type="button"
          className="btn btn-small"
          disabled={props.refreshing}
          onClick={props.onRefresh}
        >
          Thử lại
        </button>
      )}
      {status === 'unauthenticated' && source !== 'commitment' && (
        <button type="button" className="link" onClick={props.onOpenSettings}>
          Mở Cài đặt kết nối
        </button>
      )}
    </div>
  )
}

function WorkSection(
  props: BriefingBoardProps & { view: BriefingSystemView; briefing: DailyBriefingView },
) {
  const { view } = props
  return (
    <SystemSection
      view={view}
      count={view.itemCount}
      refreshing={props.refreshing}
      onRefresh={props.onRefresh}
      onOpenSettings={props.onOpenSettings}
    >
      {view.groups.length === 0
        ? // Khu đang báo lỗi thì không nói "không có việc": dòng lỗi phía trên đã nói lý do.
          view.state === 'empty' && (
            <div className="briefing-empty">
              <span className="muted">Không có việc nào đến hạn.</span>
              {view.system === 'commitment' && (
                <button type="button" className="link" onClick={props.onOpenGoals}>
                  Xem cam kết
                </button>
              )}
            </div>
          )
        : view.groups.map((group) => (
            <div key={group.group} className="briefing-group">
              <h4 className={`briefing-group-label tone-${BRIEFING_GROUP_TONES[group.group]}`}>
                {BRIEFING_GROUP_LABELS[group.group]}
                <span className="briefing-group-count">{String(group.items.length)}</span>
              </h4>
              <ul className="today-briefing-list" aria-label={BRIEFING_GROUP_LABELS[group.group]}>
                {group.items.map((item) => (
                  <WorkItem key={item.id} item={item} {...props} />
                ))}
              </ul>
            </div>
          ))}
    </SystemSection>
  )
}

function WorkItem(props: BriefingBoardProps & { item: BriefingItemView }) {
  const { item } = props
  const reference = briefingItemReference(item)
  const due = formatBriefingDueDate(item)
  return (
    <li className={`today-briefing-item tone-${BRIEFING_GROUP_TONES[item.group]}`}>
      <span className="today-briefing-copy">
        <span className="briefing-item-title">
          {reference !== null && <span className="briefing-ref">{reference}</span>}
          <strong>{item.title}</strong>
        </span>
        <span className="muted small">{item.detail ?? 'Chưa có bước tiếp theo'}</span>
      </span>
      <span className="today-briefing-meta">
        <span className="briefing-item-when">
          <span className={`commitment-attention attention-${BRIEFING_GROUP_TONES[item.group]}`}>
            {describeBriefingReason(item.reason)}
          </span>
          {due !== null && <span className="muted small">Hạn {due}</span>}
        </span>
        {item.source === 'commitment' && item.commitmentId !== null ? (
          <span className="briefing-item-actions">
            <button
              type="button"
              className="link"
              onClick={() => props.onOpenCommitment(item.commitmentId as string)}
            >
              Mở cam kết
            </button>
            {props.baEnabled && item.case !== null && (
              <BriefingCaseLink
                item={item}
                retrying={props.refreshing}
                onOpen={props.onOpenCase}
                onRetry={props.onReload}
              />
            )}
          </span>
        ) : (
          item.url !== null && (
            <a className="link" href={item.url} target="_blank" rel="noreferrer">
              {briefingItemOpenLabel(item)}
            </a>
          )
        )}
      </span>
    </li>
  )
}

function M365Section(
  props: BriefingBoardProps & { view: BriefingSystemView; briefing: DailyBriefingView },
) {
  const { view, briefing } = props
  const source = (name: BriefingSourceStateView['source']) =>
    briefing.sources.find((s) => s.source === name)
  // Một cột chỉ nói "không có gì" khi nguồn của nó chạy được; nguồn hỏng đã có dòng lỗi phía trên.
  const healthy = (...names: BriefingSourceStateView['source'][]) =>
    names.some((name) => {
      const s = source(name)
      return s !== undefined && !isBriefingSourceBroken(s)
    })
  const connected = (name: BriefingSourceStateView['source']) =>
    source(name) !== undefined && source(name)?.status !== 'not_configured'

  return (
    <SystemSection
      view={view}
      count={view.agendaCount + view.attentionCount}
      refreshing={props.refreshing}
      onRefresh={props.onRefresh}
      onOpenSettings={props.onOpenSettings}
    >
      <div className="briefing-m365">
        {connected('calendar') && (
          <div className="briefing-group">
            <h4 className="briefing-group-label">
              Lịch họp hôm nay
              <span className="briefing-group-count">{String(briefing.agenda.length)}</span>
            </h4>
            {briefing.agenda.length === 0 ? (
              healthy('calendar') && (
                <p className="briefing-empty muted">Không có cuộc họp nào hôm nay.</p>
              )
            ) : (
              <ul className="briefing-agenda" aria-label="Lịch họp hôm nay">
                {briefing.agenda.map((event) => (
                  <li key={event.id} className="briefing-agenda-item">
                    <span className="briefing-agenda-time">{formatAgendaTime(event)}</span>
                    <span className="today-briefing-copy">
                      <strong>{event.subject}</strong>
                      {event.location !== null && (
                        <span className="muted small">{event.location}</span>
                      )}
                    </span>
                    {event.online && <span className="tag">Teams</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {(connected('mail') || connected('teams')) && (
          <div className="briefing-group">
            <h4 className="briefing-group-label">
              Mail và Teams cần chú ý
              <span className="briefing-group-count">{String(briefing.attention.length)}</span>
            </h4>
            {briefing.attention.length === 0 ? (
              healthy('mail', 'teams') && (
                <p className="briefing-empty muted">Không có mail hay chat nào cần chú ý.</p>
              )
            ) : (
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
            )}
            {(['mail', 'teams'] as const).map((name) => {
              const note = attentionTruncatedNote(source(name))
              return note === null ? null : (
                <p key={name} className="muted small">
                  {note}
                </p>
              )
            })}
          </div>
        )}
      </div>
    </SystemSection>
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
