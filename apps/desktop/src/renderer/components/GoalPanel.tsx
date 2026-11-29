import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type {
  CheckInSuggestion,
  Commitment,
  CommitmentStatus,
  Conversation,
} from '@nexa/shared-types/renderer'
import { api } from '../bridge.js'
import { commitThenRefresh } from '../committed-mutation.js'
import { CommitmentEditor, type CaseOption } from './CommitmentEditor.js'
import { DestructiveActionDialog } from './DestructiveActionDialog.js'
import { EmptyState, InlineError, LoadingSkeleton } from './StateBlocks.js'
import type { Toast } from './Toasts.js'
import { UiIcon } from './UiIcon.js'
import {
  COMMITMENT_STATUS_LABELS,
  draftFromCommitment,
  draftToPayload,
  emptyCommitmentDraft,
  commitmentMetaItems,
  getCommitmentAttention,
  type CommitmentDraft,
} from './commitment-ui.js'
import { editorOpen, showEditorToggle } from './editor-disclosure-ui.js'
import { useFocusAfterSave } from './useFocusAfterSave.js'

export function GoalPanel(props: {
  conversations: readonly Conversation[]
  /** Cờ BA Workbench: tắt thì không có metadata/nút mở hồ sơ (D6). */
  baEnabled: boolean
  /** Mở từ Hôm nay: cuộn tới đúng cam kết này. */
  focusCommitmentId: string | null
  onOpenConversation: (id: string) => void
  onOpenCase: (caseId: string) => void
  /** Đường quay lại nơi đã mở Mục tiêu, nếu có. */
  onBack: (() => void) | null
  onError: (error: unknown, fallback: string) => void
  onToast: (toast: Omit<Toast, 'id'>) => void
}): React.JSX.Element {
  const { onError, baEnabled } = props
  const [commitments, setCommitments] = useState<Commitment[]>([])
  const [cases, setCases] = useState<CaseOption[] | null>(null)
  const [checkIns, setCheckIns] = useState<CheckInSuggestion[]>([])
  const [draft, setDraft] = useState<CommitmentDraft>(() => emptyCommitmentDraft())
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingCaseId, setEditingCaseId] = useState<string | null>(null)
  const [editorKey, setEditorKey] = useState(0)
  const [deleteTarget, setDeleteTarget] = useState<Commitment | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [editorRequested, setEditorRequested] = useState(false)
  const titleRef = useRef<HTMLInputElement | null>(null)
  const focusAfterSave = useFocusAfterSave(commitments)

  const activeCommitments = commitments.filter((item) => item.status !== 'completed')
  const completedCommitments = commitments.filter((item) => item.status === 'completed')
  const conversationMap = new Map(props.conversations.map((item) => [item.id, item]))
  const caseTitles = new Map((cases ?? []).map((item) => [item.id, item.title]))
  const focusMissing =
    props.focusCommitmentId !== null &&
    !loading &&
    !loadError &&
    !commitments.some((item) => item.id === props.focusCommitmentId)
  const disclosure = {
    listEmpty: activeCommitments.length === 0,
    // Tải lỗi thì chưa biết danh sách có trống không: đừng tự mở form.
    loading: loading || loadError,
  }
  const formOpen = editorOpen({
    ...disclosure,
    requested: editorRequested,
    editing: editingId !== null,
  })
  const showToggle = showEditorToggle(disclosure) && editingId === null
  const mutedCommitmentIds = new Set(
    checkIns.filter((item) => item.state === 'muted').map((item) => item.commitmentId),
  )

  const refreshCommitments = useCallback(async (): Promise<void> => {
    const [nextCommitments, nextCheckIns] = await Promise.all([
      api.commitments.list(true),
      api.checkIns.list(),
    ])
    setCommitments(nextCommitments)
    setCheckIns(nextCheckIns.suggestions)
    setLoadError(false)
  }, [])

  // Danh sách hồ sơ chỉ để hiện tên và chọn liên kết; lỗi ở đây không chặn quản lý cam kết.
  useEffect(() => {
    if (!baEnabled) {
      setCases(null)
      return
    }
    let current = true
    api.ba.checklists
      .list()
      .then((items) => {
        if (current) setCases(items.map((item) => ({ id: item.id, title: item.title })))
      })
      .catch(() => {
        if (current) setCases(null)
      })
    return () => {
      current = false
    }
  }, [baEnabled])

  useEffect(() => {
    if (props.focusCommitmentId === null || loading) return
    document
      .getElementById(`commitment-${props.focusCommitmentId}`)
      ?.scrollIntoView({ block: 'center' })
  }, [loading, props.focusCommitmentId])

  const reload = useCallback(async (): Promise<void> => {
    try {
      await refreshCommitments()
    } catch (error) {
      setLoadError(true)
      onError(error, 'Không tải được mục tiêu và cam kết.')
      throw error
    } finally {
      setLoading(false)
    }
  }, [onError, refreshCommitments])

  // `baEnabled` đổi thì đọc lại: main đã bỏ/trả lại liên kết hồ sơ theo cờ mới.
  useEffect(() => {
    void reload().catch(() => undefined)
  }, [reload, baEnabled])

  useEffect(() => {
    if (editingId !== null || editorRequested) titleRef.current?.focus()
  }, [editingId, editorRequested])

  const resetForm = (): void => {
    setDraft(emptyCommitmentDraft())
    setEditingId(null)
    setEditingCaseId(null)
    setEditorKey((key) => key + 1)
  }

  const startEditing = (commitment: Commitment): void => {
    setEditingId(commitment.id)
    setEditingCaseId(commitment.caseId)
    setEditorKey((key) => key + 1)
    setDraft(draftFromCommitment(commitment))
  }

  const submit = (): void => {
    if (busyAction !== null) return
    const payload = draftToPayload(draft, editingId === null ? undefined : editingCaseId)

    void (async () => {
      const targetId = editingId
      const actionKey = targetId === null ? 'create' : `save:${targetId}`
      setBusyAction(actionKey)
      try {
        await commitThenRefresh({
          commit: () =>
            targetId === null
              ? api.commitments.create(payload)
              : api.commitments.update(targetId, payload),
          onCommitted: (saved) => {
            resetForm()
            setEditorRequested(false)
            focusAfterSave(`commitment-${saved.id}`)
            props.onToast({
              kind: 'success',
              title: targetId === null ? 'Đã tạo cam kết.' : 'Đã cập nhật cam kết.',
            })
          },
          refresh: refreshCommitments,
          onRefreshError: () =>
            props.onToast({
              kind: 'warning',
              title: 'Đã lưu cam kết nhưng chưa làm mới được danh sách.',
            }),
        })
      } catch (error) {
        props.onError(
          error,
          targetId === null ? 'Không tạo được cam kết.' : 'Không cập nhật được cam kết.',
        )
      } finally {
        setBusyAction(null)
      }
    })()
  }

  const setStatus = (commitment: Commitment, status: CommitmentStatus): void => {
    void (async () => {
      const actionKey = `status:${commitment.id}`
      setBusyAction(actionKey)
      try {
        await commitThenRefresh({
          commit: () => api.commitments.update(commitment.id, { status }),
          onCommitted: () =>
            props.onToast({
              kind: 'success',
              title: status === 'completed' ? 'Đã hoàn thành cam kết.' : 'Đã mở lại cam kết.',
            }),
          refresh: refreshCommitments,
          onRefreshError: () =>
            props.onToast({
              kind: 'warning',
              title: 'Đã đổi trạng thái nhưng chưa làm mới được danh sách.',
            }),
        })
      } catch (error) {
        props.onError(error, 'Không đổi được trạng thái cam kết.')
      } finally {
        setBusyAction(null)
      }
    })()
  }

  const remove = (): void => {
    if (deleteTarget === null || busyAction !== null) return
    const target = deleteTarget
    void (async () => {
      setBusyAction(`delete:${target.id}`)
      try {
        await commitThenRefresh({
          commit: () => api.commitments.remove(target.id),
          onCommitted: () => {
            setCommitments((current) => current.filter((item) => item.id !== target.id))
            setDeleteTarget(null)
            if (editingId === target.id) resetForm()
            props.onToast({ kind: 'success', title: 'Đã xoá vĩnh viễn cam kết.' })
          },
          refresh: refreshCommitments,
          onRefreshError: () =>
            props.onToast({
              kind: 'warning',
              title: 'Đã xoá cam kết nhưng chưa làm mới được danh sách.',
            }),
        })
      } catch (error) {
        props.onError(error, 'Không xoá được cam kết.')
      } finally {
        setBusyAction(null)
      }
    })()
  }

  const unmuteCommitment = (commitment: Commitment): void => {
    void (async () => {
      const actionKey = `unmute:${commitment.id}`
      setBusyAction(actionKey)
      try {
        await commitThenRefresh({
          commit: () => api.checkIns.unmute(commitment.id),
          onCommitted: () =>
            props.onToast({
              kind: 'success',
              title: 'Đã bật lại nhắc việc cho cam kết.',
            }),
          refresh: refreshCommitments,
          onRefreshError: () =>
            props.onToast({
              kind: 'warning',
              title: 'Đã bật lại nhắc việc nhưng chưa làm mới được danh sách.',
            }),
        })
      } catch (error) {
        props.onError(error, 'Không bật lại được nhắc việc cho cam kết.')
      } finally {
        setBusyAction(null)
      }
    })()
  }

  return (
    <div className="goals-page">
      <header className="goals-header">
        <div>
          <p className="today-eyebrow">Việc bạn đã cam kết</p>
          <h1>Mục tiêu &amp; cam kết</h1>
          <p className="muted">
            Nexa chỉ theo dõi những cam kết bạn tự tạo. Trò chuyện và ghi nhớ không tự biến thành
            nghĩa vụ.
          </p>
        </div>
        <div className="goals-header-side">
          <div className="goal-stats" aria-label="Thống kê cam kết">
            <span className="tag">{String(activeCommitments.length)} đang theo</span>
            <span className="tag">{String(completedCommitments.length)} hoàn thành</span>
          </div>
          {showToggle && (
            <button
              type="button"
              className="btn btn-primary"
              aria-expanded={formOpen}
              aria-controls="goal-editor"
              onClick={() => setEditorRequested((open) => !open)}
            >
              Tạo cam kết mới
            </button>
          )}
        </div>
      </header>

      {props.onBack !== null && (
        <div className="nav-back">
          <button type="button" className="link" onClick={props.onBack}>
            ← Quay lại Hôm nay
          </button>
        </div>
      )}

      {focusMissing && (
        <section className="panel" role="alert">
          <strong>Cam kết này không còn khả dụng.</strong>
          <p className="muted small">
            Nó có thể đã bị xoá. Nexa không mở một cam kết khác thay thế.
          </p>
          {props.onBack !== null && (
            <button type="button" className="btn" onClick={props.onBack}>
              Quay lại Hôm nay
            </button>
          )}
        </section>
      )}

      {formOpen && (
        <section id="goal-editor" className="panel goal-editor" aria-labelledby="goal-editor-title">
          <h2 id="goal-editor-title">{editingId === null ? 'Tạo cam kết mới' : 'Sửa cam kết'}</h2>
          <CommitmentEditor
            key={editorKey}
            idPrefix="goal"
            draft={draft}
            onChange={setDraft}
            conversations={props.conversations}
            cases={props.baEnabled ? cases : null}
            {...(editingId === null ? {} : { previousCaseId: editingCaseId })}
            titleRef={titleRef}
            submitLabel={editingId === null ? 'Tạo cam kết' : 'Lưu thay đổi'}
            busyLabel={editingId === null ? 'Đang tạo…' : 'Đang cập nhật…'}
            saving={busyAction === 'create' || busyAction?.startsWith('save:') === true}
            disabled={busyAction !== null}
            onSubmit={submit}
            {...(editingId === null ? {} : { onCancel: resetForm, cancelLabel: 'Huỷ sửa' })}
          />
        </section>
      )}

      {loading ? (
        <section className="panel">
          <LoadingSkeleton label="Đang tải cam kết…" variant="cards" />
        </section>
      ) : loadError ? (
        <section className="panel">
          <InlineError
            title="Không tải được cam kết"
            detail="Các cam kết vẫn nằm an toàn trên máy; chỉ là lần đọc này không thành."
            onRetry={() => void reload().catch(() => undefined)}
          />
        </section>
      ) : (
        <>
          <CommitmentSection
            title="Đang theo dõi"
            empty="Chưa có cam kết nào. Hãy bắt đầu bằng một kết quả bạn thật sự muốn tiếp tục qua nhiều phiên làm việc."
            items={activeCommitments}
            mutedCommitmentIds={mutedCommitmentIds}
            conversations={conversationMap}
            caseTitles={baEnabled ? caseTitles : null}
            focusCommitmentId={props.focusCommitmentId}
            onOpenCase={props.onOpenCase}
            busyAction={busyAction}
            onEdit={startEditing}
            onStatus={setStatus}
            onDelete={setDeleteTarget}
            onUnmute={unmuteCommitment}
            onOpenConversation={props.onOpenConversation}
          />
          <CommitmentSection
            title="Đã hoàn thành"
            collapsible
            empty="Chưa có cam kết hoàn thành."
            items={completedCommitments}
            mutedCommitmentIds={mutedCommitmentIds}
            conversations={conversationMap}
            caseTitles={baEnabled ? caseTitles : null}
            focusCommitmentId={props.focusCommitmentId}
            onOpenCase={props.onOpenCase}
            busyAction={busyAction}
            onEdit={startEditing}
            onStatus={setStatus}
            onDelete={setDeleteTarget}
            onUnmute={unmuteCommitment}
            onOpenConversation={props.onOpenConversation}
          />
        </>
      )}

      {deleteTarget !== null && (
        <DestructiveActionDialog
          title="Xoá vĩnh viễn cam kết?"
          description={`“${deleteTarget.title}” sẽ bị xoá khỏi máy. Nếu chỉ chưa muốn theo dõi lúc này, hãy dùng trạng thái Tạm dừng.`}
          confirmLabel="Xoá cam kết"
          busy={busyAction === `delete:${deleteTarget.id}`}
          onConfirm={remove}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
    </div>
  )
}

function CommitmentSection(props: {
  title: string
  /** Thu gọn mặc định, kèm số lượng; tự mở khi cam kết đang được điều hướng tới nằm trong đó. */
  collapsible?: boolean
  empty: string
  items: readonly Commitment[]
  mutedCommitmentIds: ReadonlySet<string>
  conversations: ReadonlyMap<string, Conversation>
  /** `null` khi BA Workbench tắt: không hiện liên kết hồ sơ. */
  caseTitles: ReadonlyMap<string, string> | null
  focusCommitmentId: string | null
  onOpenCase: (caseId: string) => void
  busyAction: string | null
  onEdit: (commitment: Commitment) => void
  onStatus: (commitment: Commitment, status: CommitmentStatus) => void
  onDelete: (commitment: Commitment) => void
  onUnmute: (commitment: Commitment) => void
  onOpenConversation: (id: string) => void
}): React.JSX.Element {
  const containsFocus = props.items.some((item) => item.id === props.focusCommitmentId)
  // Chỉ xét lúc dựng: điều hướng tới Mục tiêu luôn dựng màn mới, và thẻ phải có mặt ngay lần render
  // đầu để Mục tiêu cuộn tới. Hoàn thành một cam kết sau đó không được tự mở mục này.
  const [expanded, setExpanded] = useState(containsFocus)
  const listId = useId()
  const collapsible = props.collapsible === true && props.items.length > 0
  const showList = !collapsible || expanded

  return (
    <section className="panel goal-section">
      {collapsible ? (
        <h2>
          <button
            type="button"
            className="section-toggle"
            aria-expanded={expanded}
            aria-controls={listId}
            onClick={() => setExpanded((open) => !open)}
          >
            <UiIcon name="chevron" size={18} />
            {props.title} ({String(props.items.length)})
          </button>
        </h2>
      ) : (
        <h2>{props.title}</h2>
      )}
      {!showList ? null : props.items.length === 0 ? (
        <EmptyState>
          <p className="small">{props.empty}</p>
        </EmptyState>
      ) : (
        <ul id={listId} className="goal-list" aria-label={props.title}>
          {props.items.map((commitment) => {
            const attention = getCommitmentAttention(commitment)
            const source =
              commitment.sourceConversationId === null
                ? null
                : (props.conversations.get(commitment.sourceConversationId) ?? null)
            const muted = props.mutedCommitmentIds.has(commitment.id)
            return (
              <li
                key={commitment.id}
                id={`commitment-${commitment.id}`}
                tabIndex={-1}
                className={`goal-card ${props.focusCommitmentId === commitment.id ? 'goal-card-focus' : ''}`}
              >
                <div className="goal-card-head">
                  <div className="goal-title-wrap">
                    <div className="goal-tags">
                      <span className={`commitment-attention attention-${attention.tone}`}>
                        {commitment.status === 'completed'
                          ? COMMITMENT_STATUS_LABELS.completed
                          : attention.label}
                      </span>
                      {muted && <span className="tag">Đã tắt nhắc</span>}
                      {commitment.dataScope === 'internal_only' && (
                        <span
                          className="tag"
                          title="Từng gắn với hồ sơ nghiệp vụ nên không gửi tới provider ngoài"
                        >
                          Chỉ dùng nội bộ
                        </span>
                      )}
                      {commitment.createdBy === 'agent' && (
                        <span className="tag" title="Nexa đề xuất, bạn đã xác nhận">
                          Nexa đề xuất
                        </span>
                      )}
                    </div>
                    <h3>{commitment.title}</h3>
                  </div>
                  <div className="row-actions">
                    <button
                      type="button"
                      className="btn btn-small"
                      onClick={() => props.onEdit(commitment)}
                      disabled={props.busyAction !== null}
                    >
                      Sửa
                    </button>
                    <button
                      type="button"
                      className="btn btn-small"
                      onClick={() =>
                        props.onStatus(
                          commitment,
                          commitment.status === 'completed' ? 'active' : 'completed',
                        )
                      }
                      disabled={props.busyAction !== null}
                    >
                      {props.busyAction === `status:${commitment.id}`
                        ? 'Đang cập nhật…'
                        : commitment.status === 'completed'
                          ? 'Mở lại'
                          : 'Hoàn thành'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-small btn-danger"
                      onClick={() => props.onDelete(commitment)}
                      disabled={props.busyAction !== null}
                    >
                      Xoá
                    </button>
                    {muted && (
                      <button
                        type="button"
                        className="btn btn-small"
                        onClick={() => props.onUnmute(commitment)}
                        disabled={props.busyAction !== null}
                      >
                        {props.busyAction === `unmute:${commitment.id}`
                          ? 'Đang bật lại…'
                          : 'Bật lại nhắc'}
                      </button>
                    )}
                  </div>
                </div>

                {commitment.nextAction !== null && (
                  <p className="goal-next">
                    <strong>Bước tiếp:</strong> {commitment.nextAction}
                  </p>
                )}

                <p className="goal-meta-line muted small">
                  {commitmentMetaItems(commitment, {
                    sourceTitle: source?.title ?? null,
                    caseTitle:
                      props.caseTitles !== null && commitment.caseId !== null
                        ? (props.caseTitles.get(commitment.caseId) ?? 'Mở hồ sơ liên kết')
                        : null,
                  }).map((item) => (
                    <span key={item.key} className="goal-meta-item">
                      {item.key === 'source' && item.conversationId !== null ? (
                        <button
                          type="button"
                          className="link"
                          onClick={() => props.onOpenConversation(item.conversationId as string)}
                        >
                          {item.text}
                        </button>
                      ) : item.key === 'case' ? (
                        <button
                          type="button"
                          className="link"
                          onClick={() => props.onOpenCase(item.caseId)}
                        >
                          {item.text}
                        </button>
                      ) : (
                        item.text
                      )}
                    </span>
                  ))}
                </p>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
