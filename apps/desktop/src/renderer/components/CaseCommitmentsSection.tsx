import { useCallback, useEffect, useRef, useState } from 'react'
import type { Commitment, CommitmentStatus, Conversation } from '@nexa/shared-types/renderer'
import { api } from '../bridge.js'
import { commitThenRefresh } from '../committed-mutation.js'
import { CommitmentEditor, type CaseOption } from './CommitmentEditor.js'
import { EmptyState, InlineError, LoadingSkeleton } from './StateBlocks.js'
import type { Toast } from './Toasts.js'
import {
  COMMITMENT_STATUS_LABELS,
  describeCaseLinkChange,
  draftFromCommitment,
  draftToPayload,
  emptyCommitmentDraft,
  formatCommitmentDate,
  splitCaseWork,
  type CommitmentDraft,
} from './commitment-ui.js'

type EditorState =
  | { readonly kind: 'create' }
  | { readonly kind: 'edit'; readonly commitment: Commitment }
  | { readonly kind: 'attach' }
  | null

/**
 * "Công việc của hồ sơ" (openspec `connect-today-commitments-and-cases`, D3).
 *
 * Nguồn sự thật là bảng cam kết: vùng này không có task riêng, chỉ đọc cam kết theo `caseId` và
 * ghi qua đúng các channel `commitment:*` mà Mục tiêu dùng. Hoàn thành/mở lại theo lifecycle cũ;
 * không suy ra hồ sơ xong khi hết việc mở, không suy ra việc xong khi checklist đạt.
 */
export function CaseCommitmentsSection(props: {
  caseId: string
  cases: readonly CaseOption[]
  conversations: readonly Conversation[]
  /** Báo số cam kết liên kết cho hộp thoại xoá hồ sơ. */
  onLinkedCountChange: (count: number | null) => void
  onError: (error: unknown, fallback: string) => void
  onToast: (toast: Omit<Toast, 'id'>) => void
}): React.JSX.Element {
  const { caseId, onLinkedCountChange } = props
  const [items, setItems] = useState<Commitment[]>([])
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [editor, setEditor] = useState<EditorState>(null)
  const [draft, setDraft] = useState<CommitmentDraft>(() => emptyCommitmentDraft(caseId))
  const [candidates, setCandidates] = useState<Commitment[] | null>(null)
  const [attachId, setAttachId] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  // Phản hồi của lần tải cũ (đổi hồ sơ, mutation mới hơn) không được ghi đè lần tải mới.
  const loadSeq = useRef(0)

  const refresh = useCallback(async (): Promise<void> => {
    const seq = ++loadSeq.current
    const next = await api.commitments.list(true, caseId)
    if (seq !== loadSeq.current) return
    setItems(next)
    setFailed(false)
    onLinkedCountChange(next.length)
  }, [caseId, onLinkedCountChange])

  const load = useCallback(async (): Promise<void> => {
    setLoading(true)
    try {
      await refresh()
    } catch {
      setFailed(true)
      onLinkedCountChange(null)
    } finally {
      setLoading(false)
    }
  }, [onLinkedCountChange, refresh])

  useEffect(() => {
    setEditor(null)
    void load()
  }, [load])

  const caseTitle = (id: string): string =>
    props.cases.find((item) => item.id === id)?.title ?? 'Hồ sơ khác'

  const closeEditor = (): void => {
    setEditor(null)
    setDraft(emptyCommitmentDraft(caseId))
    setAttachId('')
  }

  const mutate = (
    key: string,
    commit: () => Promise<unknown>,
    success: string,
    failure: string,
  ): void => {
    void (async () => {
      setBusy(key)
      try {
        await commitThenRefresh({
          commit,
          onCommitted: () => {
            closeEditor()
            props.onToast({ kind: 'success', title: success })
          },
          refresh,
          onRefreshError: () =>
            props.onToast({
              kind: 'warning',
              title: 'Đã lưu nhưng chưa làm mới được công việc của hồ sơ.',
            }),
        })
      } catch (error) {
        props.onError(error, failure)
      } finally {
        setBusy(null)
      }
    })()
  }

  const openAttach = (): void => {
    setEditor({ kind: 'attach' })
    setCandidates(null)
    api.commitments
      .list(true)
      .then((all) => setCandidates(all.filter((item) => item.caseId !== caseId)))
      .catch((error: unknown) => {
        setEditor(null)
        props.onError(error, 'Không tải được danh sách cam kết để gắn.')
      })
  }

  const submitEditor = (): void => {
    if (editor === null || editor.kind === 'attach') return
    if (editor.kind === 'create') {
      const payload = draftToPayload({ ...draft, caseId })
      mutate(
        'create',
        () => api.commitments.create(payload),
        'Đã tạo cam kết cho hồ sơ.',
        'Không tạo được cam kết.',
      )
      return
    }
    const target = editor.commitment
    mutate(
      `save:${target.id}`,
      () => api.commitments.update(target.id, draftToPayload(draft, target.caseId)),
      'Đã cập nhật cam kết.',
      'Không cập nhật được cam kết.',
    )
  }

  const attachTarget = candidates?.find((item) => item.id === attachId) ?? null
  const attachNotice =
    attachTarget === null ? null : describeCaseLinkChange(attachTarget.caseId, caseId, caseTitle)

  const setStatus = (commitment: Commitment, status: CommitmentStatus): void =>
    mutate(
      `status:${commitment.id}`,
      () => api.commitments.update(commitment.id, { status }),
      status === 'completed' ? 'Đã hoàn thành cam kết.' : 'Đã mở lại cam kết.',
      'Không đổi được trạng thái cam kết.',
    )

  const unlink = (commitment: Commitment): void =>
    mutate(
      `unlink:${commitment.id}`,
      () => api.commitments.update(commitment.id, { caseId: null }),
      'Đã gỡ cam kết khỏi hồ sơ. Nhãn chỉ dùng nội bộ vẫn được giữ.',
      'Không gỡ được liên kết.',
    )

  const { open, completed } = splitCaseWork(items)

  return (
    <section className="case-work" aria-labelledby="case-work-heading">
      <div className="checklist-heading">
        <div>
          <h4 id="case-work-heading">Công việc của hồ sơ</h4>
          <p className="muted small">
            Đây là các cam kết gắn với hồ sơ — cùng một bản ghi với Mục tiêu và Hôm nay. Hoàn thành
            việc không có nghĩa là hồ sơ được duyệt.
          </p>
        </div>
        <div className="row-actions">
          <button
            type="button"
            className="btn"
            disabled={busy !== null || editor !== null}
            onClick={openAttach}
          >
            Gắn cam kết có sẵn
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy !== null || editor !== null}
            onClick={() => {
              setDraft(emptyCommitmentDraft(caseId))
              setEditor({ kind: 'create' })
            }}
          >
            Thêm cam kết
          </button>
        </div>
      </div>

      {editor !== null && editor.kind !== 'attach' && (
        <div className="case-work-editor">
          <h5>{editor.kind === 'create' ? 'Cam kết mới cho hồ sơ' : 'Sửa cam kết'}</h5>
          <CommitmentEditor
            key={editor.kind === 'create' ? 'create' : editor.commitment.id}
            idPrefix="case-work"
            draft={draft}
            onChange={setDraft}
            conversations={props.conversations}
            cases={props.cases}
            caseLocked={editor.kind === 'create'}
            {...(editor.kind === 'edit' ? { previousCaseId: editor.commitment.caseId } : {})}
            submitLabel={editor.kind === 'create' ? 'Lưu cam kết' : 'Lưu thay đổi'}
            busyLabel="Đang lưu…"
            saving={busy === 'create' || busy?.startsWith('save:') === true}
            disabled={busy !== null}
            onSubmit={submitEditor}
            onCancel={closeEditor}
          />
        </div>
      )}

      {editor?.kind === 'attach' && (
        <div className="case-work-editor">
          <h5>Gắn cam kết có sẵn</h5>
          {candidates === null ? (
            <LoadingSkeleton label="Đang tải cam kết…" rows={1} />
          ) : candidates.length === 0 ? (
            <p className="muted small">Không còn cam kết nào ngoài hồ sơ này.</p>
          ) : (
            <label className="field">
              <span>Cam kết</span>
              <select
                className="input"
                value={attachId}
                onChange={(event) => setAttachId(event.target.value)}
              >
                <option value="">Chọn một cam kết…</option>
                {candidates.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.title}
                    {item.caseId === null ? '' : ` — đang ở “${caseTitle(item.caseId)}”`}
                  </option>
                ))}
              </select>
            </label>
          )}
          {attachNotice !== null && (
            <p className="link-notice small" role="status">
              {attachNotice}
            </p>
          )}
          <div className="actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={attachTarget === null || busy !== null}
              onClick={() =>
                mutate(
                  'attach',
                  () => api.commitments.update(attachId, { caseId }),
                  'Đã gắn cam kết vào hồ sơ.',
                  'Không gắn được cam kết.',
                )
              }
            >
              {busy === 'attach' ? 'Đang lưu…' : 'Lưu liên kết'}
            </button>
            <button type="button" className="btn" disabled={busy !== null} onClick={closeEditor}>
              Huỷ
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <LoadingSkeleton label="Đang tải công việc của hồ sơ…" rows={2} />
      ) : failed ? (
        <InlineError
          title="Không tải được công việc của hồ sơ."
          detail="Cam kết vẫn nằm trên máy; chỉ là lần đọc này không thành."
          onRetry={() => void load()}
        />
      ) : (
        <>
          {open.length === 0 ? (
            <EmptyState>
              <p className="small">Hồ sơ chưa có công việc nào đang mở.</p>
            </EmptyState>
          ) : (
            <CaseWorkList
              label="Công việc đang mở"
              items={open}
              busy={busy}
              onStatus={setStatus}
              onEdit={(commitment) => {
                setDraft(draftFromCommitment(commitment))
                setEditor({ kind: 'edit', commitment })
              }}
              onUnlink={unlink}
            />
          )}
          {completed.length > 0 && (
            <details className="case-work-completed">
              <summary>Đã hoàn thành ({String(completed.length)})</summary>
              <CaseWorkList
                label="Công việc đã hoàn thành"
                items={completed}
                busy={busy}
                onStatus={setStatus}
                onEdit={(commitment) => {
                  setDraft(draftFromCommitment(commitment))
                  setEditor({ kind: 'edit', commitment })
                }}
                onUnlink={unlink}
              />
            </details>
          )}
        </>
      )}
    </section>
  )
}

function CaseWorkList(props: {
  label: string
  items: readonly Commitment[]
  busy: string | null
  onStatus: (commitment: Commitment, status: CommitmentStatus) => void
  onEdit: (commitment: Commitment) => void
  onUnlink: (commitment: Commitment) => void
}): React.JSX.Element {
  return (
    <ul className="ba-list" aria-label={props.label}>
      {props.items.map((commitment) => (
        <li key={commitment.id} className="ba-card case-work-item">
          <div className="ba-card-main">
            <span className="ba-title">{commitment.title}</span>
            <span className="muted small">
              {COMMITMENT_STATUS_LABELS[commitment.status]} ·{' '}
              {commitment.nextAction ?? 'Chưa có bước tiếp theo'}
            </span>
            <span className="muted small">
              Hạn {formatCommitmentDate(commitment.dueAt)} · Check-in{' '}
              {formatCommitmentDate(commitment.checkInAt)}
            </span>
          </div>
          <div className="row-actions">
            <button
              type="button"
              className="btn btn-small"
              disabled={props.busy !== null}
              onClick={() =>
                props.onStatus(
                  commitment,
                  commitment.status === 'completed' ? 'active' : 'completed',
                )
              }
            >
              {props.busy === `status:${commitment.id}`
                ? 'Đang cập nhật…'
                : commitment.status === 'completed'
                  ? 'Mở lại'
                  : 'Hoàn thành'}
            </button>
            <button
              type="button"
              className="btn btn-small"
              disabled={props.busy !== null}
              onClick={() => props.onEdit(commitment)}
            >
              Sửa
            </button>
            <button
              type="button"
              className="btn btn-small"
              disabled={props.busy !== null}
              onClick={() => props.onUnlink(commitment)}
            >
              Gỡ khỏi hồ sơ
            </button>
          </div>
        </li>
      ))}
    </ul>
  )
}
