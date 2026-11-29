import { useCallback, useEffect, useState } from 'react'
import type { M365Status } from '@nexa/shared-types/renderer'
import { api } from '../bridge.js'
import { M365_STATE_LABELS, m365CanDisconnect, m365ConnectDisabledReason } from './m365-ui.js'
import type { Toast } from './Toasts.js'

/**
 * Kết nối Microsoft 365 (Outlook + Teams) bằng tài khoản Windows (openspec
 * `connect-microsoft-365-and-sdp`). Không có ô nhập nào: app registration lấy từ policy, tài khoản
 * lấy từ Windows. Renderer chỉ thấy trạng thái và tên tài khoản, không bao giờ thấy token.
 */
export function M365Panel(props: {
  onError: (error: unknown, fallback: string) => void
  onToast: (toast: Omit<Toast, 'id'>) => void
}): React.JSX.Element {
  const { onError, onToast } = props
  const [status, setStatus] = useState<M365Status | null>(null)
  const [busy, setBusy] = useState<'connect' | 'disconnect' | null>(null)

  const refresh = useCallback(async (): Promise<void> => {
    try {
      setStatus(await api.m365.status())
    } catch (error) {
      onError(error, 'Không đọc được trạng thái Microsoft 365.')
    }
  }, [onError])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const run = (kind: 'connect' | 'disconnect'): void => {
    void (async () => {
      setBusy(kind)
      try {
        const next = kind === 'connect' ? await api.m365.connect() : await api.m365.disconnect()
        setStatus(next)
        onToast({
          kind: 'success',
          title:
            kind === 'connect'
              ? `Đã kết nối Microsoft 365${next.account === undefined ? '' : ` — ${next.account.username}`}.`
              : 'Đã ngắt kết nối Microsoft 365 khỏi Nexa.',
        })
      } catch (error) {
        onError(
          error,
          kind === 'connect' ? 'Không kết nối được Microsoft 365.' : 'Không ngắt kết nối được.',
        )
        await refresh()
      } finally {
        setBusy(null)
      }
    })()
  }

  const disabledReason = busy !== null ? 'Đang xử lý…' : m365ConnectDisabledReason(status)
  return (
    <section className="panel" aria-labelledby="m365-title">
      <h2 id="m365-title">Kết nối Microsoft 365</h2>
      <p className="muted">
        Nexa dùng tài khoản Microsoft của tổ chức đang đăng nhập Windows để đọc mail, lịch và chat
        Teams của bạn — không cần nhập mật khẩu. Nội dung mail và chat chỉ được gửi tới model nội
        bộ. Gửi mail hay nhắn Teams luôn phải qua bước xem trước và xác nhận, và mặc định đang tắt
        (bật ở mục Dữ liệu &amp; quyền riêng tư).
      </p>

      <div className="account-status" aria-live="polite">
        {status === null ? <p>Đang tải trạng thái…</p> : <p>{M365_STATE_LABELS[status.state]}</p>}
        {status?.account !== undefined && (
          <dl className="account-details">
            <div>
              <dt>Tài khoản</dt>
              <dd>
                {status.account.name} ({status.account.username})
              </dd>
            </div>
          </dl>
        )}
      </div>

      <div className="form-actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={disabledReason !== undefined}
          title={disabledReason}
          onClick={() => run('connect')}
        >
          {busy === 'connect' ? 'Đang kết nối…' : 'Kết nối'}
        </button>
        {m365CanDisconnect(status) && (
          <button
            type="button"
            className="btn"
            disabled={busy !== null}
            onClick={() => run('disconnect')}
          >
            {busy === 'disconnect' ? 'Đang ngắt…' : 'Ngắt kết nối'}
          </button>
        )}
      </div>
      <p className="muted">
        Ngắt kết nối chỉ gỡ tài khoản khỏi Nexa — không đăng xuất Windows hay Office.
      </p>
    </section>
  )
}
