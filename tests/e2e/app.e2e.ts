import {
  test,
  expect,
  _electron as electron,
  type ElectronApplication,
  type Locator,
  type Page,
} from '@playwright/test'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { electronEnvironment } from '../support/electron-env.js'
import { IMAGE_METADATA_MARKER, makePng } from '../support/make-image.js'

/**
 * E2E desktop — T-13-13, §17.1 "E2E desktop: cấu hình LiteLLM, thêm model, chat, file attach,
 * history, lưu credential, Jira/Confluence mock và confirmation."
 *
 * Chạy app THẬT (Electron + main process + renderer), nói chuyện với mock LiteLLM và mock MCP
 * qua đúng đường mạng/stdio mà bản phát hành dùng. Khác với unit test ở chỗ nó đi qua preload
 * bridge, IPC, SQLite thật và secure storage thật.
 *
 * Giới hạn cần biết:
 *   - Chạy trên Linux. `safeStorage` ở đây dùng keyring của Linux, KHÔNG phải DPAPI của Windows
 *     (docs/OPEN-QUESTIONS.md C1). Xác minh DPAPI do job CI trên windows-latest đảm nhiệm.
 *   - Mock server không phải LiteLLM/Atlassian thật (C2).
 */

// File này chạy dưới dạng ES module nên không có `__dirname`.
const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const DESKTOP = join(ROOT, 'apps/desktop')

interface Harness {
  app: ElectronApplication
  page: Page
  litellmPort: number
  userDataDir: string
  litellm: ChildProcessWithoutNullStreams
  close: () => Promise<void>
}

/** Khởi chạy mock LiteLLM và đọc cổng nó tự chọn. */
function startMockLiteLlm(
  scenario: string,
): Promise<{ proc: ChildProcessWithoutNullStreams; port: number }> {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, [join(ROOT, 'tests/fixtures/mock-litellm-server.mjs')], {
      env: { ...process.env, MOCK_SCENARIO: scenario },
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    const timer = setTimeout(() => reject(new Error('mock litellm không khởi động')), 10_000)
    proc.stdout.setEncoding('utf8')
    proc.stdout.on('data', (chunk: string) => {
      const match = /LISTENING (\d+)/.exec(chunk)
      if (match?.[1] !== undefined) {
        clearTimeout(timer)
        resolve({ proc, port: Number(match[1]) })
      }
    })
    proc.on('error', reject)
  })
}

/**
 * Mở form tạo mới trên các màn "danh sách trước" (openspec list-first-editors). Danh sách trống thì
 * form đã mở sẵn và không có nút; có mục rồi thì phải bấm nút ở đầu trang. Chờ cho tới khi biết
 * trạng thái nào trước khi quyết định, để không đua với lần tải danh sách.
 */
async function openCreateForm(page: Page, toggleName: string, field: Locator): Promise<void> {
  const toggle = page.getByRole('button', { name: toggleName, exact: true })
  await expect(field.or(toggle).first()).toBeVisible()
  if (await field.isVisible()) return
  await toggle.click()
  await expect(field).toBeVisible()
}

/**
 * Môi trường cho MỌI lần mở Electron trong file này, kể cả lần mở lại sau restart. Lần mở lại mà
 * thiếu PATH tới mock Codex sẽ gọi `codex` thật của máy chạy test và đọc phiên ChatGPT thật.
 */
function harnessEnvironment(
  opts: { mcpScenario?: string; codexScenario?: string } = {},
): Record<string, string> {
  return electronEnvironment({
    // MCP thật chưa được chốt (A4); E2E dùng mock server nói đúng JSON-RPC.
    NEXA_MCP_COMMAND: process.execPath,
    NEXA_MCP_ARGS: join(ROOT, 'tests/fixtures/mock-mcp-server.mjs'),
    MOCK_SCENARIO: opts.mcpScenario ?? 'ok',
    // Không dùng phiên Codex thật của máy chạy test. Mock CLI vẫn đi qua đúng stdio JSON-RPC.
    PATH: `${join(ROOT, 'tests/fixtures/mock-codex-bin')}${delimiter}${process.env['PATH'] ?? ''}`,
    NEXA_E2E_NODE: process.execPath,
    NEXA_E2E_CODEX_FIXTURE: join(ROOT, 'tests/fixtures/mock-codex-app-server.mjs'),
    MOCK_CODEX_SCENARIO: opts.codexScenario ?? 'unauthenticated',
  })
}

async function launch(
  opts: { litellmScenario?: string; mcpScenario?: string; codexScenario?: string } = {},
): Promise<Harness> {
  const { proc, port } = await startMockLiteLlm(opts.litellmScenario ?? 'ok')
  const userDataDir = mkdtempSync(join(tmpdir(), 'nexa-e2e-'))

  const app = await electron.launch({
    args: [DESKTOP, `--user-data-dir=${userDataDir}`, '--no-sandbox'],
    env: harnessEnvironment(opts),
  })

  const page = await app.firstWindow()
  page.on('console', (message) => {
    if (message.type() === 'error') process.stderr.write(`[renderer console] ${message.text()}\n`)
  })
  page.on('pageerror', (error) =>
    process.stderr.write(`[renderer error] ${error.stack ?? error.message}\n`),
  )
  await page.waitForLoadState('domcontentloaded')

  return {
    app,
    page,
    litellmPort: port,
    userDataDir,
    litellm: proc,
    close: async () => {
      await app.close().catch(() => undefined)
      proc.kill('SIGTERM')
      rmSync(userDataDir, { recursive: true, force: true })
    },
  }
}

/** Cấu hình LiteLLM + một model qua đúng giao diện người dùng sẽ dùng. */
async function configureLiteLlm(h: Harness, apiKey = 'sk-e2e-0123456789abcdef'): Promise<void> {
  // Chưa có kết nối nào ⇒ app tự mở thẳng Settings.
  await expect(h.page.getByRole('heading', { name: 'Kết nối LiteLLM' })).toBeVisible()

  await h.page
    .getByLabel('Endpoint (https://…)')
    .or(h.page.locator('.field input').first())
    .fill(`http://127.0.0.1:${String(h.litellmPort)}`)
  await h.page.locator('input[type="password"]').fill(apiKey)
  await h.page.getByRole('button', { name: 'Lưu', exact: true }).click()
  await expect(h.page.getByText('Đã lưu cấu hình kết nối.')).toBeVisible({ timeout: 10_000 })

  // Lưu cấu hình KHÔNG gọi server — nó chỉ ghi vào SQLite và secure storage.
  // Phải bấm "Kiểm tra kết nối" thì mới có request thật tới LiteLLM, và đó cũng đúng là
  // việc người dùng làm sau khi nhập key.
  await h.page.getByRole('button', { name: 'Kiểm tra kết nối' }).click()
  await expect(h.page.getByText(/Kết nối thành công/)).toBeVisible({ timeout: 15_000 })

  await h.page.getByRole('tab', { name: 'Model' }).click()
  await h.page.getByPlaceholder('Model id (ví dụ gpt-5.x-internal)').fill('model-a')
  await h.page.getByPlaceholder('Tên hiển thị').fill('Model A')
  await h.page.getByRole('button', { name: 'Thêm' }).click()
  await expect(h.page.getByText('model-a')).toBeVisible()
}

/**
 * Điền và lưu kết nối Jira ở tab Jira đang mở, rồi CHỜ cho tới khi MCP khởi động xong.
 * Lưu xong là MCP bị khởi động lại; bấm tiếp ngay (gửi câu hỏi, làm mới bản tin) thì gặp đúng
 * lúc nó chưa sẵn sàng và fail theo độ trễ của máy chứ không theo logic.
 */
async function connectJira(h: Harness): Promise<void> {
  // `connection:save` từ chối (OPERATION_ALREADY_RUNNING) nếu MCP tự khởi động lúc mở app còn
  // đang chạy. Máy chậm thì test bấm Lưu trúng khoảng đó, nên phải chờ nó xong trước.
  await expect(h.page.getByLabel('Đang kết nối Jira/Confluence…')).toHaveCount(0, {
    timeout: 25_000,
  })
  // Toast "Đã lưu cấu hình kết nối." của lần lưu LiteLLM có thể còn trên màn hình; để nguyên thì
  // dòng chờ bên dưới pass nhầm dù lần lưu Jira bị từ chối.
  const closeToast = h.page.getByLabel('Đóng thông báo')
  while ((await closeToast.count()) > 0) await closeToast.first().click()
  await h.page.locator('.field input').first().fill('http://127.0.0.1:9/jira')
  await h.page
    .getByLabel('Tên đăng nhập')
    .or(h.page.locator('.field input').nth(1))
    .fill('nguyen.van.a')
  await h.page.locator('input[type="password"]').fill('PAT-e2e-0123456789')
  await h.page.getByRole('button', { name: 'Lưu', exact: true }).click()
  await expect(h.page.getByText('Đã lưu cấu hình kết nối.')).toBeVisible({ timeout: 10_000 })
  await expect(h.page.getByLabel(/Jira\/Confluence sẵn sàng/)).toBeVisible({ timeout: 25_000 })
}

/** Khớp các hằng trong tests/fixtures/mock-mcp-gateway-server.mjs. */
const MOCK_GATEWAY_TOKEN = 'GW-e2e-0123456789'
const MOCK_REDMINE_API_KEY = 'RM-e2e-0123456789'
const MOCK_REDMINE_URL = 'http://127.0.0.1:9/redmine'

/** Khởi chạy mock MCP Gateway (Redmine) và đọc cổng nó tự chọn. */
function startMockGateway(): Promise<{ proc: ChildProcessWithoutNullStreams; port: number }> {
  return new Promise((resolve, reject) => {
    const proc = spawn(
      process.execPath,
      [join(ROOT, 'tests/fixtures/mock-mcp-gateway-server.mjs')],
      { stdio: ['pipe', 'pipe', 'pipe'] },
    )
    const timer = setTimeout(() => reject(new Error('mock gateway không khởi động')), 10_000)
    proc.stdout.setEncoding('utf8')
    proc.stdout.on('data', (chunk: string) => {
      const match = /LISTENING (\d+)/.exec(chunk)
      if (match?.[1] !== undefined) {
        clearTimeout(timer)
        resolve({ proc, port: Number(match[1]) })
      }
    })
    proc.on('error', reject)
  })
}

/** Các lời gọi tool mà mock gateway đã nhận, để test khẳng định main gọi đúng và chỉ đọc. */
async function gatewayCalls(
  port: number,
): Promise<Array<{ tool: string; args: Record<string, unknown> }>> {
  const response = await fetch(`http://127.0.0.1:${String(port)}/__calls`)
  return (await response.json()) as Array<{ tool: string; args: Record<string, unknown> }>
}

/**
 * Lưu kết nối MCP Gateway rồi Redmine qua đúng giao diện, rồi bấm "Kiểm tra kết nối" ở Redmine.
 *
 * Redmine đi qua gateway nên cần cả hai. Bước kiểm tra vừa xác nhận ba header gateway đòi hỏi
 * (mock trả 401 nếu thiếu), vừa chờ server Redmine khởi động xong trước khi test đi tiếp.
 */
async function connectRedmine(h: Harness, gatewayPort: number): Promise<void> {
  const closeToasts = async (): Promise<void> => {
    const closeToast = h.page.getByLabel('Đóng thông báo')
    while ((await closeToast.count()) > 0) await closeToast.first().click()
  }

  await h.page.getByRole('tab', { name: 'MCP Gateway' }).click()
  await closeToasts()
  await h.page
    .locator('.field input')
    .first()
    .fill(`http://127.0.0.1:${String(gatewayPort)}/mcp`)
  await h.page.locator('input[type="password"]').fill(MOCK_GATEWAY_TOKEN)
  await h.page.getByRole('button', { name: 'Lưu', exact: true }).click()
  await expect(h.page.getByText('Đã lưu cấu hình kết nối.')).toBeVisible({ timeout: 10_000 })

  await h.page.getByRole('tab', { name: 'Redmine' }).click()
  await closeToasts()
  await h.page.locator('.field input').first().fill(MOCK_REDMINE_URL)
  await h.page.locator('input[type="password"]').fill(MOCK_REDMINE_API_KEY)
  await h.page.getByRole('button', { name: 'Lưu', exact: true }).click()
  await expect(h.page.getByText('Đã lưu cấu hình kết nối.')).toBeVisible({ timeout: 10_000 })

  await h.page.getByRole('button', { name: 'Kiểm tra kết nối' }).click()
  // Câu này hiện ở cả dòng trạng thái lẫn thông báo; chỉ cần một trong hai.
  await expect(h.page.getByText(/đang dùng tài khoản nguyen\.van\.a/).first()).toBeVisible({
    timeout: 15_000,
  })
}

/** Log ứng dụng trên đĩa — nơi duy nhất quan sát được thông báo OS từ ngoài tiến trình. */
function readAppLog(userDataDir: string): string {
  const path = join(userDataDir, 'logs', 'nexa.log')
  return existsSync(path) ? readFileSync(path, 'utf8') : ''
}

/**
 * Chờ một event xuất hiện trong log rồi trả về khối `fields` của từng dòng khớp.
 *
 * Trả về mảng RỖNG khi hết thời gian chờ thay vì ném: "không có thông báo nào" là một kết cục
 * mà test cần phân biệt được với "có nhưng sai nội dung", chứ không phải một lỗi hạ tầng.
 */
async function waitForLogEvent(
  userDataDir: string,
  event: string,
  timeoutMs = 20_000,
): Promise<Record<string, unknown>[]> {
  const deadline = Date.now() + timeoutMs
  let found: Record<string, unknown>[] = []
  for (;;) {
    found = readAppLog(userDataDir)
      .split('\n')
      .flatMap((line) => {
        try {
          return [JSON.parse(line) as { event?: string; fields?: Record<string, unknown> }]
        } catch {
          return []
        }
      })
      .filter((record) => record.event === event)
      .map((record) => record.fields ?? {})
    if (found.length > 0 || Date.now() >= deadline) return found
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
}

test.describe('E2E — cấu hình và chat', () => {
  test('hiển thị model Plus ngoài màn hình Chat, chọn được và nhận streaming', async () => {
    const h = await launch({ codexScenario: 'authenticated' })
    try {
      await expect(
        h.page.getByRole('heading', { name: 'Mình tiếp tục việc gì hôm nay?' }),
      ).toBeVisible()
      await h.page.getByRole('button', { name: 'Hội thoại mới', exact: true }).first().click()

      const selector = h.page.getByLabel('Chọn model')
      await expect(selector).toBeVisible()
      await expect(selector.locator('optgroup[label="ChatGPT Plus / Codex"]')).toHaveCount(1)
      await expect(selector.locator('option')).toContainText([
        'GPT-5.6 Sol · Plus',
        'GPT-5.6 Terra · Plus',
      ])
      await selector.selectOption('chatgpt:gpt-5.6-terra')
      await expect(selector).toHaveValue('chatgpt:gpt-5.6-terra')
      await expect(h.page.getByLabel('Đính kèm tài liệu hoặc ảnh')).toBeDisabled()

      const captureDir = process.env['NEXA_CAPTURE_VISUALS']
      if (captureDir !== undefined && captureDir !== '') {
        mkdirSync(captureDir, { recursive: true })
        const toastCloseButtons = h.page.getByLabel('Đóng thông báo')
        while ((await toastCloseButtons.count()) > 0) await toastCloseButtons.first().click()
        await h.page.setViewportSize({ width: 1280, height: 860 })
        await h.page.screenshot({ path: join(captureDir, 'chat-plus-default.png'), fullPage: true })
        await h.page.setViewportSize({ width: 620, height: 720 })
        await h.page.screenshot({ path: join(captureDir, 'chat-plus-narrow.png'), fullPage: true })
        await h.page.setViewportSize({ width: 1280, height: 860 })
      }

      await h.page.getByPlaceholder(/Nhập câu hỏi/).fill('Xin chào từ Nexa')
      await h.page.getByRole('button', { name: 'Gửi' }).click()

      await expect(
        h.page.getByText('Xin chào, đây là câu trả lời từ mock ChatGPT Plus.'),
      ).toBeVisible({ timeout: 20_000 })
    } finally {
      await h.close()
    }
  })

  test('giao diện sáng giữ chat, sao chép và bố cục ở các cỡ cửa sổ', async () => {
    const h = await launch({ codexScenario: 'authenticated' })
    try {
      await h.page.getByRole('button', { name: 'Hội thoại mới', exact: true }).first().click()
      await h.page.getByLabel('Nội dung câu hỏi').fill('hi')
      await h.page.getByRole('button', { name: 'Gửi', exact: true }).click()
      const firstReply = h.page.locator('.message-assistant').first()
      await expect(firstReply.getByText(/câu trả lời từ mock ChatGPT Plus/)).toBeVisible()
      await firstReply.getByLabel('Sửa tin nhắn').click()
      await firstReply.getByLabel('Nội dung tin nhắn đang sửa').fill('Hi! How can I help?')
      await firstReply.getByRole('button', { name: 'Lưu', exact: true }).click()

      await h.page.getByLabel('Nội dung câu hỏi').fill('toi muon len ke hoach thuc hien task jira')
      await h.page.getByRole('button', { name: 'Gửi', exact: true }).click()
      await expect(h.page.locator('.message-assistant')).toHaveCount(2)
      const reply = h.page.locator('.message-assistant').last()
      await expect(reply.getByText(/câu trả lời từ mock ChatGPT Plus/)).toBeVisible()
      const content =
        'Được. Bạn gửi mình nội dung task Jira hoặc các thông tin sau:\n\n' +
        '• Tiêu đề và mô tả task\n• Acceptance criteria\n• Repo/module liên quan\n' +
        '• Deadline hoặc mức độ ưu tiên\n• Ràng buộc kỹ thuật nếu có\n\n' +
        'Mình sẽ chuyển thành kế hoạch gồm: mục tiêu, các bước triển khai, phân chia subtask, tiêu chí hoàn thành, rủi ro và kế hoạch test.'
      await reply.getByLabel('Sửa tin nhắn').click()
      await reply.getByLabel('Nội dung tin nhắn đang sửa').fill(content)
      await reply.getByRole('button', { name: 'Lưu', exact: true }).click()
      await expect(reply.locator('.message-body')).toHaveText(content)
      await expect(h.page.locator('.message-date')).toHaveText('Hôm nay')

      // Keep the host clipboard untouched while checking the renderer copy action.
      await h.page.evaluate(() => {
        navigator.clipboard.writeText = async (value: string): Promise<void> => {
          sessionStorage.setItem('nexa-e2e-copied', value)
        }
      })
      await reply.getByLabel('Sao chép tin nhắn').click()
      await expect(h.page.getByText('Đã sao chép tin nhắn')).toBeVisible()
      expect(await h.page.evaluate(() => sessionStorage.getItem('nexa-e2e-copied'))).toBe(content)

      const toastCloseButtons = h.page.getByLabel('Đóng thông báo')
      while ((await toastCloseButtons.count()) > 0) await toastCloseButtons.first().click()
      const captureDir = process.env['NEXA_CAPTURE_VISUALS']
      if (captureDir) mkdirSync(captureDir, { recursive: true })
      for (const width of [1513, 1280, 900, 760, 520]) {
        await h.page.setViewportSize({ width, height: width === 1513 ? 1002 : 860 })
        await h.page.locator('.messages').evaluate((node) => {
          node.scrollTop = 0
        })
        expect(
          await h.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        ).toBe(true)
        const composer = h.page.getByLabel('Nội dung câu hỏi')
        await expect(composer).toBeVisible()
        await composer.scrollIntoViewIfNeeded()
        const box = await composer.boundingBox()
        expect(box).not.toBeNull()
        expect(box!.x).toBeGreaterThanOrEqual(0)
        expect(box!.x + box!.width).toBeLessThanOrEqual(width)
        if (captureDir) {
          await h.page.screenshot({
            path: join(captureDir, `nexa-chat-${String(width)}.png`),
            fullPage: true,
          })
        }
      }
      await h.page.setViewportSize({ width: 1280, height: 860 })
      await h.page.getByLabel('Tìm trong hội thoại').fill('Acceptance')
      await expect(h.page.locator('.conversation-list .snippet').first()).toContainText(
        'Acceptance',
      )
      await h.page.getByLabel('Tìm trong hội thoại').fill('')
      await h.page.setViewportSize({ width: 900, height: 520 })
      await h.page.locator('.sidebar').evaluate((node) => {
        node.scrollTop = node.scrollHeight
      })
      const settingsButton = h.page
        .locator('.sidebar')
        .getByRole('button', { name: 'Cài đặt', exact: true })
      await expect(settingsButton).toBeInViewport()
      await expect(h.page.locator('.conversation-row').first()).toBeInViewport()
      await expect(h.page.getByLabel('Nội dung câu hỏi')).toBeInViewport()
      if (captureDir) {
        await h.page.screenshot({ path: join(captureDir, 'nexa-chat-900x520.png') })
      }
      await settingsButton.click()
      await expect(h.page.getByRole('tablist')).toBeVisible()
    } finally {
      await h.close()
    }
  })

  test('ô chat giữ nguyên tiếng Việt và không gửi khi IME còn ghép dấu', async () => {
    const h = await launch()
    try {
      await configureLiteLlm(h)
      await h.page.getByRole('button', { name: 'Quay lại hội thoại' }).click()
      await h.page.getByRole('button', { name: 'Hội thoại mới', exact: true }).first().click()

      const composer = h.page.getByLabel('Nội dung câu hỏi')
      const vietnameseText = 'Tôi đang nhập tiếng Việt có đầy đủ dấu.'
      await expect(composer).toHaveAttribute('lang', 'vi')
      await expect(composer).toHaveAttribute('spellcheck', 'true')
      await composer.fill(vietnameseText)

      await composer.dispatchEvent('compositionstart', { data: 'ấ' })
      await composer.press('Control+Enter')
      await expect(composer).toHaveValue(vietnameseText)
      await expect(h.page.locator('.message-user')).toHaveCount(0)

      await composer.dispatchEvent('compositionend', { data: 'ấ' })
      await composer.press('Control+Enter')
      await expect(h.page.locator('.message-user').getByText(vietnameseText)).toBeVisible()
      await expect(h.page.getByText(/câu trả lời từ mock LiteLLM/)).toBeVisible({
        timeout: 20_000,
      })
    } finally {
      await h.close()
    }
  })

  test('điều hướng tab cài đặt bằng bàn phím', async () => {
    const h = await launch()
    try {
      expect(h.page.url()).toBe('nexa://app/index.html')
      const liteLlmTab = h.page.getByRole('tab', { name: 'LiteLLM' })
      const openAiTab = h.page.getByRole('tab', { name: 'OpenAI' })

      await liteLlmTab.focus()
      await h.page.keyboard.press('ArrowRight')

      await expect(openAiTab).toBeFocused()
      await expect(openAiTab).toHaveAttribute('aria-selected', 'true')
      await expect(h.page.getByRole('tabpanel')).toHaveAttribute(
        'aria-labelledby',
        'settings-tab-openai',
      )
      await expect(h.page.getByRole('heading', { name: 'Đăng nhập bằng ChatGPT' })).toBeVisible()
      await expect(h.page.getByRole('heading', { name: 'Model Codex khả dụng' })).toBeVisible()
      await expect(
        h.page.getByRole('heading', { name: 'Kết nối bằng OpenAI API key' }),
      ).toBeVisible()
    } finally {
      await h.close()
    }
  })

  test('cấu hình LiteLLM, thêm model, chat và nhận phản hồi streaming', async () => {
    const h = await launch()
    try {
      await configureLiteLlm(h)

      await h.page.getByRole('button', { name: 'Quay lại hội thoại' }).click()
      await h.page.getByRole('button', { name: 'Hội thoại mới', exact: true }).first().click()

      await h.page.getByPlaceholder(/Nhập câu hỏi/).fill('Xin chào Nexa')
      await h.page.getByRole('button', { name: 'Gửi' }).click()

      // Câu trả lời của mock được stream theo từng từ.
      await expect(h.page.getByText('Xin chào, đây là câu trả lời từ mock LiteLLM.')).toBeVisible({
        timeout: 20_000,
      })
    } finally {
      await h.close()
    }
  })

  test('memory do người dùng xác nhận được đưa vào prompt của hội thoại mới', async () => {
    const h = await launch()
    try {
      await configureLiteLlm(h)

      await h.page.getByRole('tab', { name: 'Nexa nhớ' }).click()
      await openCreateForm(h.page, 'Thêm ghi nhớ', h.page.getByLabel(/Nội dung nhớ/))
      await h.page.getByLabel(/Nội dung nhớ/).fill('Ưu tiên câu trả lời ngắn và có checklist.')
      await h.page.getByLabel('Loại ghi nhớ').selectOption('preference')
      await h.page.getByRole('button', { name: 'Lưu ghi nhớ' }).click()
      await expect(h.page.getByText('Đã lưu ghi nhớ cho Nexa.')).toBeVisible()
      await expect(h.page.getByText('Ưu tiên câu trả lời ngắn và có checklist.')).toBeVisible()

      const captureDir = process.env['NEXA_CAPTURE_VISUALS']
      if (captureDir !== undefined && captureDir !== '') {
        mkdirSync(captureDir, { recursive: true })
        const toastCloseButtons = h.page.getByLabel('Đóng thông báo')
        while ((await toastCloseButtons.count()) > 0) await toastCloseButtons.first().click()
        await h.page.setViewportSize({ width: 1280, height: 860 })
        await h.page.screenshot({ path: join(captureDir, 'memory-default.png'), fullPage: true })
        await h.page.setViewportSize({ width: 620, height: 720 })
        await h.page.screenshot({ path: join(captureDir, 'memory-narrow.png'), fullPage: true })
        await h.page.setViewportSize({ width: 1280, height: 860 })
      }

      await h.page.getByRole('button', { name: 'Hôm nay' }).click()
      await expect(
        h.page.getByRole('heading', { name: 'Mình tiếp tục việc gì hôm nay?' }),
      ).toBeVisible()
      await expect(h.page.getByRole('heading', { name: 'Nexa đang nhớ' })).toBeVisible()

      if (captureDir !== undefined && captureDir !== '') {
        await h.page.setViewportSize({ width: 1280, height: 860 })
        await h.page.screenshot({ path: join(captureDir, 'today-default.png'), fullPage: true })
        await h.page.setViewportSize({ width: 620, height: 720 })
        await h.page.screenshot({ path: join(captureDir, 'today-narrow.png'), fullPage: true })
        await h.page.setViewportSize({ width: 1280, height: 860 })
      }

      await h.page.getByRole('button', { name: 'Hội thoại mới', exact: true }).first().click()
      await h.page.getByPlaceholder(/Nhập câu hỏi/).fill('Lập kế hoạch hôm nay')
      await h.page.getByRole('button', { name: 'Gửi' }).click()
      await expect(h.page.getByText('Xin chào, đây là câu trả lời từ mock LiteLLM.')).toBeVisible({
        timeout: 20_000,
      })

      const received = (await (
        await fetch(`http://127.0.0.1:${String(h.litellmPort)}/__received`)
      ).json()) as { url: string; body: string }[]
      const chatRequest = received.find((entry) => entry.url === '/v1/chat/completions')
      expect(chatRequest).toBeDefined()
      const chatBody = JSON.parse(chatRequest?.body ?? '{}') as {
        messages?: { role: string; content: string }[]
      }
      expect(chatBody.messages).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            role: 'system',
            content: expect.stringContaining('Ưu tiên câu trả lời ngắn và có checklist.'),
          }),
        ]),
      )
    } finally {
      await h.close()
    }
  })

  test('commitment đi từ Goals tới Today, hoàn thành, mở lại và xoá an toàn', async () => {
    const h = await launch()
    try {
      await configureLiteLlm(h)
      await h.page.getByRole('button', { name: 'Quay lại hội thoại' }).click()
      await h.page.getByRole('button', { name: 'Mục tiêu' }).click()

      await expect(h.page.getByRole('heading', { name: 'Mục tiêu & cam kết' })).toBeVisible()
      // Chưa có cam kết nào ⇒ form mở sẵn, không có nút "Tạo cam kết mới".
      await expect(h.page.getByRole('button', { name: 'Tạo cam kết mới' })).toHaveCount(0)
      await h.page
        .getByLabel(/Kết quả muốn đạt/)
        .fill('Hoàn tất kế hoạch pilot Nexa cho phòng Vận hành')
      await h.page.getByLabel(/Bước tiếp theo/).fill('Chốt danh sách năm người dùng thử nghiệm')
      await h.page.getByRole('button', { name: 'Tạo cam kết', exact: true }).click()

      await expect(h.page.getByText('Đã tạo cam kết.')).toBeVisible()
      const activeList = h.page.getByRole('list', { name: 'Đang theo dõi' })
      await expect(
        activeList.getByText('Hoàn tất kế hoạch pilot Nexa cho phòng Vận hành'),
      ).toBeVisible()
      await expect(activeList.getByText(/Chốt danh sách năm người dùng/)).toBeVisible()

      // Có cam kết rồi ⇒ form đóng, thẻ vừa tạo giữ focus, dòng thông tin không lặp "Không đặt".
      const createToggle = h.page.getByRole('button', { name: 'Tạo cam kết mới' })
      await expect(createToggle).toHaveAttribute('aria-expanded', 'false')
      await expect(h.page.getByLabel(/Kết quả muốn đạt/)).toHaveCount(0)
      const createdCard = activeList
        .locator('li')
        .filter({ hasText: 'Hoàn tất kế hoạch pilot Nexa cho phòng Vận hành' })
      await expect(createdCard).toBeFocused()
      await expect(createdCard).not.toContainText('Không đặt')
      await expect(createdCard).not.toContainText('Không gắn hội thoại')

      // Đóng form không làm mất bản nháp.
      await createToggle.click()
      await expect(createToggle).toHaveAttribute('aria-expanded', 'true')
      await expect(h.page.getByLabel(/Kết quả muốn đạt/)).toBeFocused()
      await h.page.getByLabel(/Kết quả muốn đạt/).fill('Bản nháp còn giữ')
      await createToggle.click()
      await expect(h.page.getByLabel(/Kết quả muốn đạt/)).toHaveCount(0)
      await createToggle.click()
      await expect(h.page.getByLabel(/Kết quả muốn đạt/)).toHaveValue('Bản nháp còn giữ')
      await h.page.getByLabel(/Kết quả muốn đạt/).fill('')
      await createToggle.click()

      const captureDir = process.env['NEXA_CAPTURE_VISUALS']
      if (captureDir !== undefined && captureDir !== '') {
        mkdirSync(captureDir, { recursive: true })
        const toastCloseButtons = h.page.getByLabel('Đóng thông báo')
        while ((await toastCloseButtons.count()) > 0) await toastCloseButtons.first().click()
        await h.page.setViewportSize({ width: 1280, height: 860 })
        await h.page.screenshot({ path: join(captureDir, 'goals-default.png'), fullPage: true })
        await h.page.setViewportSize({ width: 620, height: 720 })
        await h.page.screenshot({ path: join(captureDir, 'goals-narrow.png'), fullPage: true })
        await h.page.setViewportSize({ width: 1280, height: 860 })
      }

      await h.page.getByRole('button', { name: 'Hôm nay' }).click()
      const todayCommitments = h.page.getByRole('list', { name: 'Cam kết cần chú ý' })
      await expect(
        todayCommitments.getByText('Hoàn tất kế hoạch pilot Nexa cho phòng Vận hành'),
      ).toBeVisible()
      if (captureDir !== undefined && captureDir !== '') {
        await h.page.screenshot({
          path: join(captureDir, 'today-with-commitment-default.png'),
          fullPage: true,
        })
        await h.page.setViewportSize({ width: 620, height: 720 })
        await h.page.screenshot({
          path: join(captureDir, 'today-with-commitment-narrow.png'),
          fullPage: true,
        })
        await h.page.setViewportSize({ width: 1280, height: 860 })
      }
      await todayCommitments.getByRole('button', { name: /Hoàn tất kế hoạch pilot Nexa/ }).click()

      await expect(h.page.getByRole('heading', { name: 'Mục tiêu & cam kết' })).toBeVisible()
      await h.page
        .getByRole('list', { name: 'Đang theo dõi' })
        .getByRole('button', { name: 'Hoàn thành' })
        .click()
      await expect(h.page.getByText('Đã hoàn thành cam kết.')).toBeVisible()
      // "Đã hoàn thành" thu gọn mặc định, có số lượng.
      const completedToggle = h.page.getByRole('button', { name: 'Đã hoàn thành (1)' })
      await expect(completedToggle).toHaveAttribute('aria-expanded', 'false')
      await completedToggle.click()
      const completedList = h.page.getByRole('list', { name: 'Đã hoàn thành' })
      await expect(
        completedList.getByText('Hoàn tất kế hoạch pilot Nexa cho phòng Vận hành'),
      ).toBeVisible()

      await completedList.getByRole('button', { name: 'Mở lại' }).click()
      await expect(h.page.getByText('Đã mở lại cam kết.')).toBeVisible()
      await h.page
        .getByRole('list', { name: 'Đang theo dõi' })
        .getByRole('button', { name: 'Xoá' })
        .click()

      const dialog = h.page.getByRole('alertdialog', { name: 'Xoá vĩnh viễn cam kết?' })
      await expect(dialog).toContainText('Nếu chỉ chưa muốn theo dõi')
      await dialog.getByRole('button', { name: 'Xoá cam kết' }).click()
      await expect(h.page.getByText('Đã xoá vĩnh viễn cam kết.')).toBeVisible()
      await expect(h.page.getByText('Hoàn tất kế hoạch pilot Nexa cho phòng Vận hành')).toHaveCount(
        0,
      )
    } finally {
      await h.close()
    }
  })

  test('proactive check-in là opt-in, bốn action chỉ đổi state local và Activity filter được', async () => {
    const h = await launch()
    try {
      const closeToasts = async (): Promise<void> => {
        const closeButtons = h.page.getByLabel('Đóng thông báo')
        while ((await closeButtons.count()) > 0) await closeButtons.first().click()
      }
      await configureLiteLlm(h)
      await h.page.getByRole('button', { name: 'Quay lại hội thoại' }).click()
      await h.page.getByRole('button', { name: 'Mục tiêu' }).click()

      const titles = {
        snooze: 'Check-in E2E — nhắc lại sau',
        dismiss: 'Check-in E2E — bỏ qua',
        mute: 'Check-in E2E — không nhắc nữa',
        act: 'Check-in E2E — thực hiện',
      } as const
      for (const title of Object.values(titles)) {
        await openCreateForm(h.page, 'Tạo cam kết mới', h.page.getByLabel(/Kết quả muốn đạt/))
        await h.page.getByLabel(/Kết quả muốn đạt/).fill(title)
        await h.page.getByLabel(/Bước tiếp theo/).fill('Mở cam kết và tự quyết định bước tiếp theo')
        await h.page.getByLabel('Hạn hoàn thành').fill('2020-01-01T09:00')
        await h.page.getByRole('button', { name: 'Tạo cam kết', exact: true }).click()
        await expect(
          h.page.getByRole('list', { name: 'Đang theo dõi' }).getByText(title),
        ).toBeVisible()
      }

      await h.page.getByRole('button', { name: 'Hôm nay' }).click()
      // Đang tắt ⇒ chỉ một dòng "Nhắc việc" thu gọn ở cuối, không có thẻ "Cần check-in" phía trên.
      await expect(h.page.getByRole('heading', { name: 'Nhắc việc', exact: true })).toBeVisible()
      await expect(h.page.getByRole('heading', { name: 'Cần check-in' })).toHaveCount(0)
      await expect(h.page.getByText(/Đóng Nexa là dừng hẳn/)).toBeVisible()
      await expect(h.page.getByRole('button', { name: 'Bật nhắc việc' })).toBeVisible()
      await expect(h.page.getByRole('list', { name: 'Check-in cần chú ý' })).toHaveCount(0)

      await h.page.getByRole('button', { name: 'Bật nhắc việc' }).click()
      const checkIns = h.page.getByRole('list', { name: 'Check-in cần chú ý' })
      for (const title of Object.values(titles)) {
        await expect(checkIns.getByText(title)).toBeVisible()
      }

      const captureDir = process.env['NEXA_CAPTURE_VISUALS']
      if (captureDir !== undefined && captureDir !== '') {
        mkdirSync(captureDir, { recursive: true })
        await closeToasts()
        await h.page.setViewportSize({ width: 1280, height: 860 })
        await h.page.screenshot({
          path: join(captureDir, 'check-ins-today-default.png'),
          fullPage: true,
        })
        await h.page.setViewportSize({ width: 620, height: 720 })
        await h.page.screenshot({
          path: join(captureDir, 'check-ins-today-narrow.png'),
          fullPage: true,
        })
        await h.page.setViewportSize({ width: 1280, height: 860 })
      }

      // Có check-in chờ ⇒ khối check-in đứng trước bản tin.
      const checkInsTop = await h.page
        .getByRole('heading', { name: 'Cần check-in' })
        .evaluate((el) => el.getBoundingClientRect().top)
      const briefingTop = await h.page
        .getByRole('heading', { name: 'Việc cần làm' })
        .evaluate((el) => el.getBoundingClientRect().top)
      expect(checkInsTop).toBeLessThan(briefingTop)

      const itemFor = (title: string) => checkIns.locator('li').filter({ hasText: title })
      // Mặc định mỗi thẻ chỉ có ba nút; Bỏ qua và Không nhắc nữa nằm trong "Tuỳ chọn khác".
      await expect(itemFor(titles.dismiss).getByRole('button', { name: 'Bỏ qua' })).toHaveCount(0)

      // Escape đóng phần mở rộng và trả focus về đúng nút đã mở nó.
      const more = itemFor(titles.act).getByRole('button', { name: 'Tuỳ chọn khác' })
      await more.focus()
      await h.page.keyboard.press('Enter')
      await expect(more).toHaveAttribute('aria-expanded', 'true')
      await h.page.keyboard.press('Escape')
      await expect(more).toHaveAttribute('aria-expanded', 'false')
      await expect(more).toBeFocused()

      // Hẹn lại: hai lần bấm, chọn thẳng thời lượng.
      await itemFor(titles.snooze).getByRole('button', { name: 'Nhắc lại sau' }).click()
      await itemFor(titles.snooze).getByRole('button', { name: '1 ngày' }).click()
      await expect(itemFor(titles.snooze)).toHaveCount(0)
      await itemFor(titles.dismiss).getByRole('button', { name: 'Tuỳ chọn khác' }).click()
      await itemFor(titles.dismiss).getByRole('button', { name: 'Bỏ qua' }).click()
      await expect(itemFor(titles.dismiss)).toHaveCount(0)
      await itemFor(titles.mute).getByRole('button', { name: 'Tuỳ chọn khác' }).click()
      await itemFor(titles.mute).getByRole('button', { name: 'Không nhắc việc này nữa' }).click()
      await expect(itemFor(titles.mute)).toHaveCount(0)
      await itemFor(titles.act).getByRole('button', { name: 'Thực hiện' }).click()

      await expect(h.page.getByRole('heading', { name: 'Mục tiêu & cam kết' })).toBeVisible()
      const mutedCard = h.page
        .getByRole('list', { name: 'Đang theo dõi' })
        .locator('li')
        .filter({ hasText: titles.mute })
      await expect(mutedCard.getByText('Đã tắt nhắc')).toBeVisible()
      await mutedCard.getByRole('button', { name: 'Bật lại nhắc' }).click()
      await expect(h.page.getByText('Đã bật lại nhắc việc cho cam kết.')).toBeVisible()

      await h.page.getByRole('button', { name: 'Hôm nay' }).click()
      await expect(checkIns.getByText(titles.mute)).toBeVisible()

      await h.page.getByRole('button', { name: 'Hoạt động' }).click()
      await expect(h.page.getByRole('heading', { name: 'Hoạt động' })).toBeVisible()
      await h.page.getByLabel('Loại hoạt động').selectOption('suggestion')
      await h.page.getByLabel('Trạng thái').selectOption('muted')
      const activity = h.page.getByRole('list', { name: 'Dòng thời gian hoạt động' })
      await expect(activity.getByText(titles.mute)).toBeVisible()
      await expect(activity.getByText('Đã tắt nhắc', { exact: true }).first()).toBeVisible()
      await expect(activity.getByText(titles.snooze)).toHaveCount(0)

      await h.page.getByLabel('Trạng thái').selectOption('all')
      await expect(activity.getByText('Đã nhắc lại sau', { exact: true }).first()).toBeVisible()
      await expect(activity.getByText('Đã bỏ qua', { exact: true }).first()).toBeVisible()
      await expect(activity.getByText('Đã bật lại nhắc', { exact: true }).first()).toBeVisible()

      if (captureDir !== undefined && captureDir !== '') {
        await closeToasts()
        await h.page.setViewportSize({ width: 1280, height: 860 })
        await h.page.screenshot({
          path: join(captureDir, 'activity-default.png'),
          fullPage: true,
        })
        await h.page.setViewportSize({ width: 620, height: 720 })
        await h.page.screenshot({
          path: join(captureDir, 'activity-narrow.png'),
          fullPage: true,
        })
        await h.page.setViewportSize({ width: 1280, height: 860 })
      }

      await h.page.getByRole('button', { name: 'Hôm nay' }).click()
      await h.page.getByRole('button', { name: 'Tắt nhắc việc' }).click()
      await expect(h.page.getByRole('button', { name: 'Bật nhắc việc' })).toBeVisible()
      await expect(h.page.getByRole('list', { name: 'Check-in cần chú ý' })).toHaveCount(0)
    } finally {
      await h.close()
    }
  })

  test('thông báo OS gửi đúng một lần với nội dung chung chung khi cửa sổ không được nhìn', async () => {
    const h = await launch()
    try {
      await configureLiteLlm(h)
      await h.page.getByRole('button', { name: 'Quay lại hội thoại' }).click()

      // ── Hai công tắc, và chúng phải mặc định TẮT ────────────────────────
      await h.page.getByRole('button', { name: 'Cài đặt' }).click()
      await h.page.getByRole('tab', { name: 'Dữ liệu & quyền riêng tư' }).click()

      const osToggle = h.page.getByRole('checkbox', {
        name: /Gửi thông báo hệ thống khi có việc tới hạn/,
      })
      const contentToggle = h.page.getByRole('checkbox', { name: /Cho thông báo nêu tên cam kết/ })
      await expect(osToggle).not.toBeChecked()
      await expect(contentToggle).not.toBeChecked()
      // Mô tả phải nói thẳng rủi ro màn hình khoá, không chỉ ghi "hiển thị chi tiết".
      await expect(h.page.getByText(/màn hình khoá/)).toBeVisible()

      const captureDir = process.env['NEXA_CAPTURE_VISUALS']
      if (captureDir !== undefined && captureDir !== '') {
        mkdirSync(captureDir, { recursive: true })
        for (const [width, height, name] of [
          [1280, 860, 'notification-settings-default.png'],
          [620, 720, 'notification-settings-narrow.png'],
        ] as const) {
          await h.page.setViewportSize({ width, height })
          await h.page.screenshot({ path: join(captureDir, name), fullPage: true })
        }
        await h.page.setViewportSize({ width: 1280, height: 860 })
      }

      // Nội dung là tuỳ chọn PHỤ: không bật được khi thông báo còn tắt.
      await expect(contentToggle).toBeDisabled()

      // `Notification.isSupported()` là false trên một số desktop environment Linux (và trong
      // WSL không có notification daemon). Cả hai nhánh dưới đây đều là hợp đồng phải giữ —
      // nhánh "có hỗ trợ" là nhánh khẳng định việc gộp và nội dung chung chung, và nó chạy trên
      // CI Windows cũng như Linux có libnotify.
      const notificationsSupported = await osToggle.isEnabled()
      if (notificationsSupported) {
        // Không dùng `check()`: công tắc này chỉ đổi sau một vòng IPC lưu cài đặt, còn `check()`
        // đòi trạng thái đổi ngay sau cú bấm nên fail tuỳ theo độ trễ của máy.
        await osToggle.click()
        await expect(osToggle).toBeChecked()
        await expect(contentToggle).toBeEnabled()
        // Cố ý KHÔNG bật nội dung — đây là mặc định cần kiểm chứng.
        await expect(contentToggle).not.toBeChecked()
      } else {
        // Nói rõ lý do và vô hiệu hoá công tắc, thay vì bật một tính năng không chạy.
        await expect(h.page.getByText(/không hỗ trợ thông báo/)).toBeVisible()
      }

      // ── Một cam kết đã quá hạn ─────────────────────────────────────────
      await h.page.getByRole('button', { name: 'Mục tiêu' }).click()
      const title = 'Thông báo E2E — cam kết quá hạn'
      await openCreateForm(h.page, 'Tạo cam kết mới', h.page.getByLabel(/Kết quả muốn đạt/))
      await h.page.getByLabel(/Kết quả muốn đạt/).fill(title)
      await h.page.getByLabel(/Bước tiếp theo/).fill('Mở cam kết và tự quyết định bước tiếp theo')
      await h.page.getByLabel('Hạn hoàn thành').fill('2020-01-01T09:00')
      await h.page.getByRole('button', { name: 'Tạo cam kết', exact: true }).click()
      await expect(
        h.page.getByRole('list', { name: 'Đang theo dõi' }).getByText(title),
      ).toBeVisible()

      // ── Ẩn cửa sổ, rồi bật nhắc việc ───────────────────────────────────
      // Bật nhắc việc TRƯỚC khi ẩn sẽ khiến `checkin:setEnabled` reconcile trong lúc cửa sổ còn
      // focus — và lúc đó notifier im lặng đúng theo hợp đồng. Nên phải ẩn trước.
      await h.app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0]?.hide()
      })
      await h.page.evaluate(async () => {
        await window.nexa?.invoke('checkin:setEnabled', { enabled: true })
      })

      if (notificationsSupported) {
        const sent = await waitForLogEvent(h.userDataDir, 'check-in-notification-sent')
        expect(sent, 'gộp thành đúng một thông báo').toHaveLength(1)
        expect(sent[0]?.['count']).toBe(1)
        // Đây là khẳng định quan trọng nhất của test này: nội dung ra khỏi vùng mã hoá của Nexa
        // phải là chung chung, vì người dùng chưa bật `notificationShowContent`.
        expect(sent[0]?.['withContent']).toBe(false)
      } else {
        // Không hỗ trợ thì phải im lặng VÀ ghi lại vì sao — "không thấy thông báo nào" là loại
        // lỗi không điều tra được nếu không có dòng log này.
        //
        // Lý do là `os-notifications-disabled`, không phải `platform-unsupported`: công tắc bị
        // vô hiệu hoá nên setting không bao giờ bật lên được, và notifier dừng ở điều kiện
        // opt-in trước cả khi hỏi tới nền tảng. Đúng thứ tự mà spec yêu cầu — kiểm tra trước,
        // rồi mới không hứa.
        const skipped = await waitForLogEvent(h.userDataDir, 'check-in-notification-skipped')
        expect(skipped.map((line) => line['reason'])).toContain('os-notifications-disabled')
        expect(await waitForLogEvent(h.userDataDir, 'check-in-notification-sent', 1_000)).toEqual(
          [],
        )
      }

      // Tên cam kết KHÔNG được rời vùng mã hoá — kể cả vào log trên đĩa.
      expect(readAppLog(h.userDataDir)).not.toContain(title)

      // Hôm nay vẫn là nguồn sự thật: hiện lại cửa sổ và suggestion còn đó.
      await h.app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0]?.show()
      })
      await h.page.getByRole('button', { name: 'Hôm nay' }).click()
      await expect(
        h.page.getByRole('list', { name: 'Check-in cần chú ý' }).getByText(title),
      ).toBeVisible()
      // Và Hôm nay phải nói thẳng rằng nhắc việc chết cùng tiến trình.
      await expect(h.page.getByText(/Đóng Nexa là dừng hẳn/)).toBeVisible()
    } finally {
      await h.close()
    }
  })

  test('phản hồi chạm giới hạn độ dài được báo là chưa đầy đủ và có hướng tiếp tục', async () => {
    const h = await launch({ litellmScenario: 'length' })
    try {
      await configureLiteLlm(h)
      await h.page.getByRole('button', { name: 'Quay lại hội thoại' }).click()
      await h.page.getByRole('button', { name: 'Hội thoại mới', exact: true }).first().click()

      await h.page.getByPlaceholder(/Nhập câu hỏi/).fill('Cho tôi một báo cáo dài')
      await h.page.getByRole('button', { name: 'Gửi' }).click()

      await expect(h.page.getByText(/Phần đầu câu trả lời/)).toBeVisible({ timeout: 20_000 })
      await expect(h.page.getByText(/Câu trả lời này chưa đầy đủ/)).toBeVisible()
      await expect(h.page.getByText(/nhắn “tiếp tục”/)).toBeVisible()
    } finally {
      await h.close()
    }
  })

  test('request chậm chỉ hiện nút Dừng trong đúng hội thoại', async () => {
    const h = await launch({ litellmScenario: 'slow' })
    try {
      await configureLiteLlm(h)
      await h.page.getByRole('button', { name: 'Quay lại hội thoại' }).click()
      await h.page.getByRole('button', { name: 'Hội thoại mới', exact: true }).first().click()

      await h.page.getByPlaceholder(/Nhập câu hỏi/).fill('Lượt chat đang chờ')
      await h.page.getByRole('button', { name: 'Gửi' }).click()
      await expect(h.page.getByRole('button', { name: 'Dừng' })).toBeVisible()

      await h.page.getByRole('button', { name: 'Hội thoại mới', exact: true }).first().click()
      await expect(h.page.getByRole('button', { name: 'Đang xử lý…' })).toBeDisabled()
      await expect(h.page.getByRole('button', { name: 'Dừng' })).toHaveCount(0)

      await h.page.getByRole('button', { name: /Lượt chat đang chờ/ }).click()
      await expect(h.page.getByRole('button', { name: 'Dừng' })).toBeVisible()
      await h.page.getByRole('button', { name: 'Dừng' }).click()
      await expect(h.page.getByRole('button', { name: 'Gửi' })).toBeVisible()
    } finally {
      await h.close()
    }
  })

  test('sửa và xoá một tin nhắn lẻ (OPEN-QUESTIONS D4)', async () => {
    const h = await launch()
    try {
      await configureLiteLlm(h)
      await h.page.getByRole('button', { name: 'Quay lại hội thoại' }).click()
      await h.page.getByRole('button', { name: 'Hội thoại mới', exact: true }).first().click()

      await h.page.getByPlaceholder(/Nhập câu hỏi/).fill('Nội dung ban đầu')
      await h.page.getByRole('button', { name: 'Gửi' }).click()
      const userMessage = h.page.locator('.message-user').first()
      await expect(userMessage.getByText('Nội dung ban đầu')).toBeVisible()

      await userMessage.hover()
      await userMessage.getByLabel('Sửa tin nhắn').click()
      await userMessage.locator('textarea').fill('Nội dung đã sửa')
      await userMessage.getByRole('button', { name: 'Lưu' }).click()

      await expect(userMessage.getByText('Nội dung đã sửa')).toBeVisible()
      await expect(userMessage.locator('.message-header-left').getByText(/đã sửa/)).toBeVisible()

      const deleteButton = userMessage.getByLabel('Xoá tin nhắn')
      await deleteButton.click()
      let deleteDialog = h.page.getByRole('alertdialog')
      await expect(deleteDialog.getByText('Xoá tin nhắn?')).toBeVisible()
      await expect(deleteDialog.getByRole('button', { name: 'Huỷ' })).toBeFocused()
      await h.page.keyboard.press('Escape')
      await expect(deleteDialog).toBeHidden()
      await expect(deleteButton).toBeFocused()

      await deleteButton.click()
      deleteDialog = h.page.getByRole('alertdialog')
      await deleteDialog.getByRole('button', { name: 'Xoá tin nhắn' }).click()

      await expect(userMessage.getByText('Tin nhắn đã bị xoá.')).toBeVisible()
      await expect(userMessage.getByText('Nội dung đã sửa')).toHaveCount(0)
    } finally {
      await h.close()
    }
  })

  test('API key gửi trong header Authorization, không nằm trong URL', async () => {
    const h = await launch()
    try {
      await configureLiteLlm(h, 'sk-e2e-bi-mat-0123456789')

      const received = (await (
        await fetch(`http://127.0.0.1:${String(h.litellmPort)}/__received`)
      ).json()) as { url: string; auth: string | null; requestId: string | null }[]

      const authed = received.filter((r) => r.auth !== null)
      expect(authed.length).toBeGreaterThan(0)
      expect(authed[0]?.auth).toBe('Bearer sk-e2e-bi-mat-0123456789')
      // §9.3: key không được xuất hiện ở bất kỳ chỗ nào khác.
      for (const entry of received) {
        expect(entry.url).not.toContain('sk-e2e')
      }
    } finally {
      await h.close()
    }
  })

  test('mỗi request mang X-Request-ID để đối chiếu với log LiteLLM (§15.2)', async () => {
    const h = await launch()
    try {
      await configureLiteLlm(h)
      const received = (await (
        await fetch(`http://127.0.0.1:${String(h.litellmPort)}/__received`)
      ).json()) as { url: string; requestId: string | null }[]

      const models = received.find((r) => r.url === '/v1/models')
      expect(models?.requestId).toMatch(/^req_[0-9a-f]{32}$/)
    } finally {
      await h.close()
    }
  })
})

test.describe('E2E — credential không rò rỉ', () => {
  test('renderer không đọc được API key qua bridge', async () => {
    const h = await launch()
    try {
      await configureLiteLlm(h, 'sk-e2e-tuyet-mat-0123456789')

      // Đúng những gì một đoạn mã bị chèn vào renderer sẽ thử làm.
      const leaked = await h.page.evaluate(async () => {
        const api = (
          window as unknown as { nexa: { invoke: (c: string, p?: unknown) => Promise<unknown> } }
        ).nexa
        const connections = await api.invoke('connection:list')
        const settings = await api.invoke('settings:get')
        const diagnostics = await api.invoke('diagnostics:appInfo')
        return JSON.stringify({ connections, settings, diagnostics })
      })

      expect(leaked).not.toContain('sk-e2e-tuyet-mat')
      // Chỉ có cờ boolean, không có giá trị.
      expect(leaked).toContain('hasCredential')
    } finally {
      await h.close()
    }
  })

  test('preload chỉ nhận channel trong danh sách trắng', async () => {
    const h = await launch()
    try {
      const result = await h.page.evaluate(async () => {
        const api = (
          window as unknown as { nexa: { invoke: (c: string, p?: unknown) => Promise<unknown> } }
        ).nexa
        return api.invoke('fs:readFile', { path: '/etc/passwd' })
      })
      expect(JSON.stringify(result)).toContain('VALIDATION_FAILED')
    } finally {
      await h.close()
    }
  })

  test('renderer không gọi được mạng — CSP chặn connect-src', async () => {
    const h = await launch()
    try {
      const blocked = await h.page.evaluate(async () => {
        try {
          await fetch('http://127.0.0.1:1/should-be-blocked')
          return 'KHÔNG BỊ CHẶN'
        } catch {
          return 'bị chặn'
        }
      })
      expect(blocked).toBe('bị chặn')
    } finally {
      await h.close()
    }
  })
})

test.describe('E2E — xác nhận thao tác thay đổi dữ liệu (§10.2)', () => {
  test('tool write hiện bản xem trước và chỉ chạy sau khi người dùng xác nhận', async () => {
    const h = await launch({ litellmScenario: 'tool-call' })
    try {
      await configureLiteLlm(h)

      // Cấu hình Jira để MCP khởi động được.
      await h.page.getByRole('tab', { name: 'Jira' }).click()
      await connectJira(h)

      await h.page.getByRole('button', { name: 'Quay lại hội thoại' }).click()
      await h.page.getByRole('button', { name: 'Hội thoại mới', exact: true }).first().click()
      await h.page.getByPlaceholder(/Nhập câu hỏi/).fill('Tạo giúp tôi một task')
      await h.page.getByRole('button', { name: 'Gửi' }).click()

      // §10.2: phải hiện màn hình xác nhận với đủ thông tin.
      const dialog = h.page.getByRole('dialog')
      await expect(dialog).toBeVisible({ timeout: 25_000 })
      await expect(dialog.getByText('Xác nhận thao tác thay đổi dữ liệu')).toBeVisible()
      await expect(dialog.getByText('jira_create_issue')).toBeVisible()
      // Tiêu đề xuất hiện hai chỗ trong preview: ô "Dữ liệu sẽ được gửi đi" và bảng
      // "Sẽ bị thay đổi". Cả hai đều đúng — chỉ định rõ chỗ nào để locator không mơ hồ.
      await expect(dialog.locator('dl').getByText('Task từ E2E')).toBeVisible()
      await expect(dialog.locator('td.after')).toHaveText('Task từ E2E')
      // §10.2 cấm nhãn mơ hồ: phải là "Xác nhận" và "Huỷ".
      await expect(dialog.getByRole('button', { name: 'Xác nhận' })).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Huỷ' })).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Huỷ' })).toBeFocused()

      // §17.2 kịch bản 2: huỷ ⇒ không có gì được gửi tới hệ thống đích.
      await h.page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()
    } finally {
      await h.close()
    }
  })
})

test.describe('E2E — bản tin công việc cá nhân (openspec add-daily-briefing)', () => {
  test('bản tin hiện từ cam kết khi chưa có Redmine, rồi có thêm việc Redmine sau khi kết nối', async () => {
    const h = await launch()
    const gateway = await startMockGateway()
    try {
      await configureLiteLlm(h)
      await h.page.getByRole('button', { name: 'Quay lại hội thoại' }).click()

      // Một cam kết quá hạn: đủ để bản tin có việc mà không cần Redmine.
      await h.page.getByRole('button', { name: 'Mục tiêu' }).click()
      await openCreateForm(h.page, 'Tạo cam kết mới', h.page.getByLabel(/Kết quả muốn đạt/))
      await h.page.getByLabel(/Kết quả muốn đạt/).fill('Gửi báo cáo vận hành tháng 8')
      await h.page.getByLabel(/Bước tiếp theo/).fill('Xin số liệu từ phòng Kế toán')
      const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 16)
      await h.page.getByLabel('Hạn hoàn thành').fill(yesterday)
      await h.page.getByRole('button', { name: 'Tạo cam kết', exact: true }).click()
      await expect(h.page.getByText('Đã tạo cam kết.')).toBeVisible()

      await h.page.getByRole('button', { name: 'Hôm nay' }).click()
      const briefing = h.page.getByRole('region', { name: 'Việc cần làm' })

      // Nguồn cục bộ chạy được dù chưa cấu hình Redmine.
      const overdue = briefing.getByRole('list', { name: 'Quá hạn' })
      await expect(overdue.getByText('Gửi báo cáo vận hành tháng 8')).toBeVisible()
      await expect(overdue.getByText('Quá hạn 1 ngày')).toBeVisible()

      // Nguồn thiếu phải NÓI RA, không được im lặng thành "không có việc nào".
      // Nguồn chưa kết nối gom thành MỘT dòng ở cuối bản tin, vẫn nêu tên từng nguồn.
      const setup = briefing.getByText(/^Chưa kết nối .* nên bản tin chưa có việc từ/)
      await expect(setup).toHaveCount(1)
      await expect(setup).toContainText('Redmine')
      await expect(setup).toContainText('ServiceDesk Plus')
      await expect(briefing.getByRole('button', { name: 'Thiết lập kết nối' })).toBeVisible()
      await expect(briefing.getByText(/Chưa gồm lịch họp/)).toBeVisible()

      const captureDir = process.env['NEXA_CAPTURE_VISUALS']
      if (captureDir !== undefined && captureDir !== '') {
        mkdirSync(captureDir, { recursive: true })
        const toastCloseButtons = h.page.getByLabel('Đóng thông báo')
        while ((await toastCloseButtons.count()) > 0) await toastCloseButtons.first().click()
        await h.page.screenshot({
          path: join(captureDir, 'briefing-no-redmine-default.png'),
          fullPage: true,
        })
      }

      // Kết nối Redmine rồi mở lại Hôm nay ⇒ việc được giao xuất hiện, chia đúng nhóm. KHÔNG bấm
      // "Làm mới": lưu kết nối phải tự dọn cache bản tin, nếu không dòng "chưa kết nối" ở trên
      // còn nằm lại tới hết ngày.
      await h.page.getByRole('button', { name: 'Cài đặt', exact: true }).click()
      await connectRedmine(h, gateway.port)

      await h.page.getByRole('button', { name: 'Quay lại hội thoại' }).click()
      await h.page.getByRole('button', { name: 'Hôm nay' }).click()

      await expect(overdue.getByText('Rà soát log pilot tuần này')).toBeVisible({ timeout: 25_000 })
      await expect(
        briefing
          .getByRole('list', { name: 'Đến hạn hôm nay' })
          .getByText('Chuẩn bị số liệu cho báo cáo vận hành'),
      ).toBeVisible()
      await expect(
        briefing.getByRole('list', { name: 'Đang làm' }).getByText('Dọn backlog kỹ thuật'),
      ).toBeVisible()
      // Cam kết cục bộ vẫn còn nguyên bên cạnh việc Redmine.
      await expect(overdue.getByText('Gửi báo cáo vận hành tháng 8')).toBeVisible()
      await expect(briefing.getByText(/Chưa kết nối Redmine/)).toHaveCount(0)

      // Mã `#id` và liên kết dựng từ URL Redmine đã cấu hình, không phải URL gateway.
      await expect(overdue.getByText('#501')).toBeVisible()
      await expect(overdue.getByRole('link', { name: 'Mở trên Redmine' })).toHaveAttribute(
        'href',
        `${MOCK_REDMINE_URL}/issues/501`,
      )

      // Bản tin chỉ đọc: đúng một lời gọi `search_issues` với bộ lọc cố định. `get_current_user`
      // chỉ đến từ lúc khởi động server và bước kiểm tra kết nối. (Mock trả isError nếu bộ lọc lệch.)
      const calls = await gatewayCalls(gateway.port)
      const searches = calls.filter((c) => c.tool === 'redmine-search_issues')
      expect(searches).toHaveLength(1)
      expect(searches[0]?.args).toMatchObject({ assigned_to_id: 'me', status: 'open' })
      expect(
        calls.filter(
          (c) => c.tool !== 'redmine-search_issues' && c.tool !== 'redmine-get_current_user',
        ),
      ).toEqual([])

      if (captureDir !== undefined && captureDir !== '') {
        const toastCloseButtons = h.page.getByLabel('Đóng thông báo')
        while ((await toastCloseButtons.count()) > 0) await toastCloseButtons.first().click()
        await h.page.setViewportSize({ width: 1280, height: 860 })
        await h.page.screenshot({
          path: join(captureDir, 'briefing-default.png'),
          fullPage: true,
        })
        await h.page.setViewportSize({ width: 620, height: 720 })
        await h.page.screenshot({ path: join(captureDir, 'briefing-narrow.png'), fullPage: true })
        await h.page.setViewportSize({ width: 1280, height: 860 })
      }
    } finally {
      gateway.proc.kill('SIGTERM')
      await h.close()
    }
  })
})

test.describe('E2E — cam kết từ hội thoại', () => {
  test('Nexa đề xuất cam kết, người dùng xác nhận rồi thấy nó trong Mục tiêu và Hoạt động', async () => {
    const h = await launch({ litellmScenario: 'commitment-tool' })
    try {
      await configureLiteLlm(h)

      // Quyền ghi mới ⇒ mặc định tắt. Không bật thì model không có tool để gọi.
      await h.page.getByRole('tab', { name: 'Dữ liệu & quyền riêng tư' }).click()
      const commitmentToolToggle = h.page.getByRole('checkbox', {
        name: /Cho Nexa đề xuất tạo và cập nhật cam kết/,
      })
      // Checkbox là controlled và chỉ lật sau khi main lưu xong setting, nên dùng click + assert
      // có retry thay vì `check()` (check() kiểm tra state ngay sau cú click, chưa kịp round-trip).
      await commitmentToolToggle.click()
      await expect(commitmentToolToggle).toBeChecked()

      await h.page.getByRole('button', { name: 'Quay lại hội thoại' }).click()
      await h.page.getByRole('button', { name: 'Hội thoại mới', exact: true }).first().click()
      await h.page
        .getByPlaceholder(/Nhập câu hỏi/)
        .fill('Thứ 6 tuần sau tôi phải gửi báo cáo quý cho sếp')
      await h.page.getByRole('button', { name: 'Gửi' }).click()

      const dialog = h.page.getByRole('dialog')
      await expect(dialog).toBeVisible({ timeout: 25_000 })
      // Đích phải nói rõ là dữ liệu cục bộ, không mượn nhãn Jira.
      await expect(dialog.getByText('Dữ liệu trên máy bạn')).toBeVisible()
      await expect(dialog.getByText('Gửi báo cáo quý cho sếp')).toBeVisible()
      // Mốc tương đối đã được phân giải thành ngày giờ tuyệt đối để người dùng bắt lỗi.
      await expect(dialog.locator('dl')).toContainText(/\d{4}/)
      await expect(dialog.locator('dl')).not.toContainText('thứ 6 tuần sau')

      await dialog.getByRole('button', { name: 'Xác nhận' }).click()
      await expect(dialog).toBeHidden({ timeout: 15_000 })

      await h.page.getByRole('button', { name: 'Mục tiêu' }).click()
      const activeList = h.page.getByRole('list', { name: 'Đang theo dõi' })
      await expect(
        activeList.getByRole('heading', { name: 'Gửi báo cáo quý cho sếp' }),
      ).toBeVisible()
      await expect(activeList.getByText('Nexa đề xuất')).toBeVisible()

      await h.page.getByRole('button', { name: 'Hoạt động' }).click()
      await h.page.getByLabel('Nguồn').selectOption('agent')
      const timeline = h.page.getByRole('list', { name: 'Dòng thời gian hoạt động' })
      await expect(timeline.getByText('Nexa đề xuất').first()).toBeVisible()
    } finally {
      await h.close()
    }
  })
})

test.describe('E2E — thu hẹp danh mục tool theo ngữ cảnh (ADR 0009)', () => {
  test('câu hỏi Confluence chỉ gửi tool Confluence, kèm đường mở rộng', async () => {
    const h = await launch()
    try {
      await configureLiteLlm(h)

      // Cấu hình Jira để MCP khởi động được — mock MCP công bố cả tool Jira lẫn Confluence,
      // nên đây đúng là tình huống preset phải lọc bớt.
      await h.page.getByRole('tab', { name: 'Jira' }).click()
      await connectJira(h)

      await h.page.getByRole('button', { name: 'Quay lại hội thoại' }).click()
      await h.page.getByRole('button', { name: 'Hội thoại mới', exact: true }).first().click()
      await h.page.getByPlaceholder(/Nhập câu hỏi/).fill('Tìm trang wiki về quy trình onboarding')
      await h.page.getByRole('button', { name: 'Gửi' }).click()
      await expect(h.page.getByText('Xin chào, đây là câu trả lời từ mock LiteLLM.')).toBeVisible({
        timeout: 25_000,
      })

      const received = (await (
        await fetch(`http://127.0.0.1:${String(h.litellmPort)}/__received`)
      ).json()) as { url: string; body: string }[]

      const chat = received.filter((r) => r.url === '/v1/chat/completions')
      expect(chat.length).toBeGreaterThan(0)
      const tools = (
        JSON.parse(chat[chat.length - 1]?.body ?? '{}') as {
          tools?: { function: { name: string } }[]
        }
      ).tools
      const names = (tools ?? []).map((t) => t.function.name)

      expect(names).toContain('confluence_get_page')
      expect(names).toContain('confluence_search')
      // Đây là điểm của cả ADR 0009: tool Jira tồn tại và được phép, nhưng không được gửi đi.
      expect(names).not.toContain('jira_get_issue')
      expect(names).not.toContain('jira_create_issue')
      // Và model luôn có đường lấy lại danh mục đầy đủ.
      expect(names).toContain('nexa_mo_rong_tool')
    } finally {
      await h.close()
    }
  })
})

test.describe('E2E — agent tuỳ biến (openspec add-custom-agents)', () => {
  test('agent chỉ đọc đổi prompt và thu hẹp tool thật sự gửi tới model', async () => {
    const h = await launch()
    try {
      await configureLiteLlm(h)
      await h.page.getByRole('tab', { name: 'Jira' }).click()
      await connectJira(h)

      // Tạo agent qua đúng màn hình người dùng thấy.
      await h.page.getByRole('button', { name: 'Agent', exact: true }).click()
      await openCreateForm(h.page, 'Tạo agent mới', h.page.getByLabel(/^Tên/))
      await h.page.getByLabel(/^Tên/).fill('Trợ lý chỉ đọc')
      await h.page.getByLabel(/^Hướng dẫn/).fill('Luôn trả lời bằng đúng một câu ngắn.')
      await h.page.getByLabel('Phạm vi công cụ tối đa').selectOption('jira-read')
      await h.page.getByRole('button', { name: 'Tạo agent', exact: true }).click()
      await expect(h.page.getByText('Đã tạo agent.')).toBeVisible({ timeout: 10_000 })
      await expect(h.page.getByRole('heading', { name: /Trợ lý chỉ đọc/ })).toBeVisible()

      const captureDir = process.env['NEXA_CAPTURE_VISUALS']
      if (captureDir !== undefined && captureDir !== '') {
        mkdirSync(captureDir, { recursive: true })
        const toastCloseButtons = h.page.getByLabel('Đóng thông báo')
        while ((await toastCloseButtons.count()) > 0) await toastCloseButtons.first().click()
        await h.page.setViewportSize({ width: 1280, height: 860 })
        await h.page.screenshot({ path: join(captureDir, 'agents-default.png'), fullPage: true })
      }

      // Chọn agent trong hội thoại mới rồi hỏi một câu đòi GHI.
      await h.page.getByRole('button', { name: 'Hội thoại mới', exact: true }).first().click()
      await h.page.getByLabel('Chọn agent').selectOption({ label: 'Trợ lý chỉ đọc' })
      await h.page.getByPlaceholder(/Nhập câu hỏi/).fill('Tạo giúp tôi một issue Jira mới')
      await h.page.getByRole('button', { name: 'Gửi' }).click()
      await expect(h.page.getByText('Xin chào, đây là câu trả lời từ mock LiteLLM.')).toBeVisible({
        timeout: 25_000,
      })

      const received = (await (
        await fetch(`http://127.0.0.1:${String(h.litellmPort)}/__received`)
      ).json()) as { url: string; body: string }[]
      const chat = received.filter((r) => r.url === '/v1/chat/completions')
      const body = JSON.parse(chat[chat.length - 1]?.body ?? '{}') as {
        messages?: { role: string; content: string }[]
        tools?: { function: { name: string } }[]
      }

      if (captureDir !== undefined && captureDir !== '') {
        await h.page.screenshot({ path: join(captureDir, 'agents-chat.png'), fullPage: true })
      }

      // Prompt gốc đứng trước, hướng dẫn agent nối sau.
      const system = body.messages?.find((m) => m.role === 'system')?.content ?? ''
      expect(system.startsWith('Bạn là Nexa')).toBe(true)
      expect(system).toContain('Luôn trả lời bằng đúng một câu ngắn.')

      // Trần chỉ đọc: câu hỏi đòi ghi cũng không làm tool ghi xuất hiện.
      const names = (body.tools ?? []).map((t) => t.function.name)
      expect(names).toContain('jira_get_issue')
      expect(names).not.toContain('jira_create_issue')
    } finally {
      await h.close()
    }
  })
})

test.describe('E2E — lịch sử tồn tại qua các lần khởi động', () => {
  test('hội thoại được lưu và đọc lại sau khi mở lại app', async () => {
    const first = await launch()
    let userDataDir: string
    try {
      await configureLiteLlm(first)
      await first.page.getByRole('button', { name: 'Quay lại hội thoại' }).click()
      await first.page.getByRole('button', { name: 'Hội thoại mới', exact: true }).first().click()
      await first.page.getByPlaceholder(/Nhập câu hỏi/).fill('Câu hỏi cần nhớ')
      await first.page.getByRole('button', { name: 'Gửi' }).click()
      await expect(first.page.locator('.message-user').getByText('Câu hỏi cần nhớ')).toBeVisible()
      await expect(first.page.getByText(/câu trả lời từ mock/)).toBeVisible({ timeout: 20_000 })

      userDataDir = first.userDataDir
      await first.app.close()
      first.litellm.kill('SIGTERM')
    } catch (error) {
      await first.close()
      throw error
    }

    // Mở lại với cùng thư mục dữ liệu.
    const second = await electron.launch({
      args: [DESKTOP, `--user-data-dir=${userDataDir}`, '--no-sandbox'],
      env: harnessEnvironment(),
    })
    try {
      const page = await second.firstWindow()
      await page.waitForLoadState('domcontentloaded')
      // Today là home surface sau khi mở lại app. Hội thoại đã lưu phải xuất hiện trong phần tiếp
      // tục công việc; mở nó rồi mới kiểm chứng nội dung được giải mã từ SQLite.
      const recentConversations = page.getByRole('region', { name: 'Hội thoại gần đây' })
      await recentConversations.getByRole('button', { name: /Câu hỏi cần nhớ/ }).click()
      await expect(page.locator('.message-user').getByText('Câu hỏi cần nhớ')).toBeVisible({
        timeout: 20_000,
      })
    } finally {
      await second.close()
      rmSync(userDataDir, { recursive: true, force: true })
    }
  })
})

/** Khớp `DRAWIO_SAMPLE` trong tests/fixtures/mock-litellm-server.mjs (kịch bản `file-block`). */
const DRAWIO_SAMPLE = [
  '<mxfile host="Nexa E2E">',
  '  <diagram name="Đăng nhập">',
  '    <mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/></root></mxGraphModel>',
  '  </diagram>',
  '</mxfile>',
].join('\n')
const DRAWIO_FILE_NAME = 'luong-dang-nhap.drawio'
const DRAWIO_QUESTION = 'Vẽ giúp sơ đồ luồng đăng nhập'

/**
 * Bấm Tải xuống ở thẻ file rồi chờ toast "Đã lưu".
 *
 * Hộp thoại Lưu native là thứ DUY NHẤT bị thay — không kịch bản hoá được từ renderer. IPC
 * `file:save`, việc main kiểm lại khối và `FileWriter` đều là mã thật.
 */
async function downloadDrawio(app: ElectronApplication, page: Page, target: string): Promise<void> {
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = () => Promise.resolve({ canceled: false, filePath: filePath as string })
  }, target)
  const download = page.getByRole('button', { name: `Tải xuống ${DRAWIO_FILE_NAME}` })
  await expect(download).toBeVisible({ timeout: 20_000 })
  await download.click()
  await expect(page.getByText(`Đã lưu ${DRAWIO_FILE_NAME}`)).toBeVisible({ timeout: 10_000 })
}

test.describe('E2E — tải file sinh ra trong câu trả lời (openspec add-generated-file-download)', () => {
  test('khối drawio thành thẻ file, tải xuống ra đúng từng ký tự trong fence', async () => {
    const h = await launch({ litellmScenario: 'file-block' })
    try {
      await configureLiteLlm(h)
      await h.page.getByRole('button', { name: 'Quay lại hội thoại' }).click()
      await h.page.getByRole('button', { name: 'Hội thoại mới', exact: true }).first().click()
      await h.page.getByPlaceholder(/Nhập câu hỏi/).fill(DRAWIO_QUESTION)
      await h.page.getByRole('button', { name: 'Gửi' }).click()

      const target = join(h.userDataDir, DRAWIO_FILE_NAME)
      await downloadDrawio(h.app, h.page, target)
      expect(readFileSync(target, 'utf8')).toBe(DRAWIO_SAMPLE)
    } finally {
      await h.close()
    }
  })

  test('mở lại app, hội thoại cũ vẫn có thẻ file và vẫn tải xuống được', async () => {
    const first = await launch({ litellmScenario: 'file-block' })
    let userDataDir: string
    try {
      await configureLiteLlm(first)
      await first.page.getByRole('button', { name: 'Quay lại hội thoại' }).click()
      await first.page.getByRole('button', { name: 'Hội thoại mới', exact: true }).first().click()
      await first.page.getByPlaceholder(/Nhập câu hỏi/).fill(DRAWIO_QUESTION)
      await first.page.getByRole('button', { name: 'Gửi' }).click()
      await expect(
        first.page.getByRole('button', { name: `Tải xuống ${DRAWIO_FILE_NAME}` }),
      ).toBeVisible({ timeout: 20_000 })

      userDataDir = first.userDataDir
      await first.app.close()
      first.litellm.kill('SIGTERM')
    } catch (error) {
      await first.close()
      throw error
    }

    // Lần mở thứ hai không có LiteLLM: thẻ file phải dựng lại từ `message.content` đã lưu.
    const second = await electron.launch({
      args: [DESKTOP, `--user-data-dir=${userDataDir}`, '--no-sandbox'],
      env: harnessEnvironment(),
    })
    try {
      const page = await second.firstWindow()
      await page.waitForLoadState('domcontentloaded')
      const recentConversations = page.getByRole('region', { name: 'Hội thoại gần đây' })
      await recentConversations.getByRole('button', { name: new RegExp(DRAWIO_QUESTION) }).click()

      const target = join(userDataDir, DRAWIO_FILE_NAME)
      await downloadDrawio(second, page, target)
      expect(readFileSync(target, 'utf8')).toBe(DRAWIO_SAMPLE)
    } finally {
      await second.close()
      rmSync(userDataDir, { recursive: true, force: true })
    }
  })
})

test.describe('E2E — đính kèm ảnh (openspec add-multi-format-file-upload)', () => {
  test('ảnh đi tới model đã gỡ metadata, và bị chặn ở model chỉ đọc chữ', async () => {
    const h = await launch({ litellmScenario: 'vision' })
    try {
      await configureLiteLlm(h)

      // Model thứ hai, lần này có đánh dấu "Đọc được ảnh".
      await h.page.getByPlaceholder('Model id (ví dụ gpt-5.x-internal)').fill('model-vision')
      await h.page.getByPlaceholder('Tên hiển thị').fill('Model có thị giác')
      await h.page.getByLabel('Đọc được ảnh').check()
      await h.page.getByRole('button', { name: 'Thêm' }).click()
      await expect(h.page.getByText('model-vision')).toBeVisible()

      // Ảnh thật trên đĩa, mang sẵn một chunk metadata để đối chứng.
      const imagePath = join(h.userDataDir, 'so-do-kien-truc.png')
      writeFileSync(imagePath, makePng(64, 32))

      // Hộp thoại native là thứ DUY NHẤT bị thay thế — không kịch bản hoá được từ renderer.
      // FileBroker, worker trích xuất, chính sách và đường gửi model đều là mã thật.
      await h.app.evaluate(({ dialog }, picked) => {
        dialog.showOpenDialog = () =>
          Promise.resolve({ canceled: false, filePaths: [picked as string] })
      }, imagePath)

      await h.page.getByRole('button', { name: 'Hội thoại mới', exact: true }).first().click()
      const selector = h.page.getByLabel('Chọn model')
      await selector.selectOption('litellm:model-a')

      await h.page.getByLabel('Đính kèm tài liệu hoặc ảnh').click()
      await expect(h.page.locator('.attachments .chip').first()).toContainText(
        'so-do-kien-truc.png',
      )

      // Model chưa khai đọc được ảnh ⇒ nói rõ lý do và khoá nút Gửi, không để người dùng bấm
      // rồi mới nhận lỗi từ gateway.
      await h.page.getByLabel('Nội dung câu hỏi').fill('So do nay noi gi?')
      await expect(h.page.getByText(/chỉ đọc văn bản, không xem được ảnh/)).toBeVisible()
      await expect(h.page.getByRole('button', { name: 'Gửi' })).toBeDisabled()

      // Đổi sang model đọc được ảnh ⇒ mở khoá, không phải chọn lại file.
      await selector.selectOption('litellm:model-vision')
      await expect(h.page.getByText(/chỉ đọc văn bản, không xem được ảnh/)).toBeHidden()
      await h.page.getByRole('button', { name: 'Gửi' }).click()

      // Mock nói lại chính xác những gì nó nhận được: có ảnh, đúng media type, và metadata
      // đã bị gỡ. Đây là chỗ khẳng định thứ THẬT SỰ rời khỏi máy, không phải trạng thái UI.
      const reply = h.page.getByText(/CO-ANH|KHONG-CO-ANH/)
      await expect(reply).toBeVisible({ timeout: 30_000 })
      await expect(reply).toContainText('CO-ANH image/png')
      await expect(reply).toContainText('DA-GO-METADATA')
      expect(makePng(64, 32).toString('latin1')).toContain(IMAGE_METADATA_MARKER)
    } finally {
      await h.close()
    }
  })
})

test.describe('E2E — provider ngoài tổ chức (OPEN-QUESTIONS F1)', () => {
  /**
   * Mock LiteLLM đóng thế api.openai.com được vì giao thức giống hệt — đó chính là lý do
   * `OpenAiCompatibleClient` không có gì riêng cho LiteLLM.
   *
   * Test này kiểm chứng bất biến T16 của threat model qua ĐÚNG đường thật: UI → preload →
   * IPC → main → document policy. Unit test đã bao phủ logic; ở đây xác nhận nó thực sự được
   * nối vào và người dùng thực sự bị chặn.
   */
  async function configureOpenAi(h: Harness): Promise<void> {
    await h.page.getByRole('tab', { name: 'OpenAI' }).click()
    await expect(h.page.getByRole('heading', { name: 'Kết nối bằng OpenAI API key' })).toBeVisible()

    // Endpoint được điền sẵn https://api.openai.com — thay bằng mock để không gọi ra Internet.
    await h.page
      .locator('.field input')
      .first()
      .fill(`http://127.0.0.1:${String(h.litellmPort)}`)
    await h.page.locator('input[type="password"]').fill('sk-openai-e2e-0123456789')
    await h.page.getByRole('button', { name: 'Lưu', exact: true }).click()
    await expect(h.page.getByText('Đã lưu cấu hình kết nối.')).toBeVisible({ timeout: 10_000 })

    await h.page.getByRole('tab', { name: 'Model' }).click()
    await h.page.getByLabel('Provider').selectOption('openai')
    await h.page.getByPlaceholder('Model id (ví dụ gpt-5.x-internal)').fill('gpt-4o')
    await h.page.getByPlaceholder('Tên hiển thị').fill('GPT-4o ngoài')
    await h.page.getByRole('button', { name: 'Thêm' }).click()
    await expect(h.page.getByText('GPT-4o ngoài')).toBeVisible()
  }

  test('tab OpenAI cảnh báo rõ rằng dữ liệu ra ngoài tổ chức', async () => {
    const h = await launch()
    try {
      await configureLiteLlm(h)
      await h.page.getByRole('tab', { name: 'OpenAI' }).click()

      // §11.2 yêu cầu hiển thị cảnh báo dữ liệu. Đây là chỗ nó phải xuất hiện đầu tiên.
      await expect(h.page.getByText(/dịch vụ bên ngoài tổ chức/)).toBeVisible()
      await expect(h.page.getByText(/đính kèm tài liệu bị CHẶN theo mặc định/)).toBeVisible()
    } finally {
      await h.close()
    }
  })

  test('model ngoài hiện nhãn cảnh báo và bảng model ghi rõ provider', async () => {
    const h = await launch()
    try {
      await configureLiteLlm(h)
      await configureOpenAi(h)

      // Bảng model phải phân biệt được provider — cùng model id có thể ở hai nơi.
      await expect(h.page.locator('.external-tag').first()).toBeVisible()
    } finally {
      await h.close()
    }
  })

  test('chọn model ngoài trong chat thì hiện cảnh báo dữ liệu', async () => {
    const h = await launch()
    try {
      await configureLiteLlm(h)
      await configureOpenAi(h)

      await h.page.getByRole('button', { name: 'Quay lại hội thoại' }).click()
      await h.page.getByRole('button', { name: 'Hội thoại mới', exact: true }).first().click()
      await h.page.getByLabel('Chọn model').selectOption('openai:gpt-4o')

      await expect(h.page.getByText(/nằm ngoài tổ chức/)).toBeVisible()
      await expect(h.page.locator('.chat-header-right .external-tag')).toBeVisible()
    } finally {
      await h.close()
    }
  })

  test('chat KHÔNG kèm tài liệu vẫn gửi được tới model ngoài', async () => {
    const h = await launch()
    try {
      await configureLiteLlm(h)
      await configureOpenAi(h)

      await h.page.getByRole('button', { name: 'Quay lại hội thoại' }).click()
      await h.page.getByRole('button', { name: 'Hội thoại mới', exact: true }).first().click()
      await h.page.getByLabel('Chọn model').selectOption('openai:gpt-4o')

      await h.page.getByPlaceholder(/Nhập câu hỏi/).fill('Xin chào model ngoài')
      await h.page.getByRole('button', { name: 'Gửi' }).click()

      // Chính sách chặn TÀI LIỆU, không kiểm duyệt chat — người dùng vẫn tự gõ được gì họ muốn.
      // Test này chạy ~19s khi máy rảnh nên 20s không còn chỗ thở lúc máy tải; 45s vẫn bắt được
      // trường hợp gửi thật sự bị chặn.
      await expect(h.page.getByText(/câu trả lời từ mock/)).toBeVisible({ timeout: 45_000 })
    } finally {
      await h.close()
    }
  })
})

test.describe('E2E — bàn phím và màu giao diện (openspec add-ui-ux-refresh)', () => {
  test('Ctrl+K vào ô tìm, Ctrl+N tạo hội thoại, và cả hai đứng yên khi dialog đang mở', async () => {
    const h = await launch()
    try {
      await configureLiteLlm(h)
      await h.page.getByRole('button', { name: 'Quay lại hội thoại' }).click()
      const list = h.page.getByRole('navigation', { name: 'Danh sách hội thoại' })
      const conversations = list.locator('.conversation-item')
      const search = h.page.getByLabel('Tìm trong hội thoại')

      await h.page.keyboard.press('Control+K')
      await expect(search).toBeFocused()

      const before = await conversations.count()
      await h.page.keyboard.press('Control+N')
      await expect(conversations).toHaveCount(before + 1)
      await expect(h.page.getByPlaceholder(/Nhập câu hỏi/)).toBeVisible()

      await list.getByLabel('Xoá hội thoại').first().click()
      const dialog = h.page.getByRole('alertdialog')
      await expect(dialog).toBeVisible()
      await h.page.keyboard.press('Control+N')
      await h.page.keyboard.press('Control+K')
      // Khẳng định một việc KHÔNG xảy ra thì phải chờ quá thời gian nó sẽ xảy ra: tạo hội thoại
      // là một vòng IPC + SQLite cục bộ, xong trong vài chục ms.
      await h.page.waitForTimeout(1_000)
      await expect(dialog).toBeVisible()
      await expect(search).not.toBeFocused()
      await expect(conversations).toHaveCount(before + 1)
      await h.page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()
    } finally {
      await h.close()
    }
  })

  test('phím mũi tên đi qua các mục Cài đặt, và màu đã chọn còn sau khi mở lại app', async () => {
    const first = await launch()
    let userDataDir: string
    try {
      // Profile mới ⇒ sidebar nói rõ chưa có hội thoại thay vì để trống.
      await expect(first.page.getByText('Chưa có hội thoại nào.')).toBeVisible()
      // Chưa có kết nối nào ⇒ app mở thẳng Cài đặt ở mục LiteLLM.
      const tab = (name: string) => first.page.getByRole('tab', { name, exact: true })
      await expect(tab('LiteLLM')).toHaveAttribute('aria-selected', 'true')
      await tab('LiteLLM').focus()

      await first.page.keyboard.press('ArrowDown')
      await expect(tab('OpenAI')).toBeFocused()
      await expect(tab('OpenAI')).toHaveAttribute('aria-selected', 'true')
      await first.page.keyboard.press('End')
      await expect(tab('Chẩn đoán')).toBeFocused()
      // Đi quá cuối thì vòng về đầu, và ngược lại.
      await first.page.keyboard.press('ArrowDown')
      await expect(tab('LiteLLM')).toBeFocused()
      await first.page.keyboard.press('ArrowUp')
      await expect(tab('Chẩn đoán')).toBeFocused()
      await first.page.keyboard.press('ArrowUp')
      await expect(tab('Giao diện')).toBeFocused()
      await expect(tab('Giao diện')).toHaveAttribute('aria-selected', 'true')

      const dark = first.page
        .getByRole('group', { name: 'Màu giao diện' })
        .getByRole('button', { name: 'Tối' })
      await dark.click()
      // `aria-pressed` chỉ đổi sau khi main đã ghi vào SQLite, nên đóng app sau dòng này là an toàn.
      await expect(dark).toHaveAttribute('aria-pressed', 'true')
      await expect(first.page.locator('html')).toHaveAttribute('data-theme', 'dark')

      userDataDir = first.userDataDir
      await first.app.close()
      first.litellm.kill('SIGTERM')
    } catch (error) {
      await first.close()
      throw error
    }

    const second = await electron.launch({
      args: [DESKTOP, `--user-data-dir=${userDataDir}`, '--no-sandbox'],
      env: harnessEnvironment(),
    })
    try {
      const page = await second.firstWindow()
      await page.waitForLoadState('domcontentloaded')
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
      await page.getByRole('tab', { name: 'Giao diện', exact: true }).click()
      await expect(
        page.getByRole('group', { name: 'Màu giao diện' }).getByRole('button', { name: 'Tối' }),
      ).toHaveAttribute('aria-pressed', 'true')
    } finally {
      await second.close()
      rmSync(userDataDir, { recursive: true, force: true })
    }
  })
})

/**
 * Cờ `baWorkbench` mặc định TẮT — bật qua đúng ô người dùng bấm, không đi đường tắt IPC.
 *
 * Dùng `click()` rồi assert chứ không dùng `check()`: ô này là controlled checkbox, trạng thái
 * chỉ đổi sau khi IPC lưu xong và App nhận lại settings mới. `check()` khẳng định trạng thái
 * ngay sau cú click nên nó thua cuộc đua đó.
 */
async function enableBaWorkbench(h: Harness): Promise<void> {
  await h.page.getByRole('tab', { name: 'Dữ liệu & quyền riêng tư' }).click()
  const toggle = h.page.getByLabel('Bật không gian Nghiệp vụ')
  await toggle.click()
  await expect(toggle).toBeChecked()
  await h.page.getByRole('button', { name: 'Quay lại hội thoại' }).click()
}

test.describe('E2E — không gian Nghiệp vụ (BA)', () => {
  test('đích Nghiệp vụ chỉ hiện khi cờ được bật', async () => {
    const h = await launch()
    try {
      await expect(h.page.getByRole('button', { name: 'Nghiệp vụ' })).toHaveCount(0)

      // App chưa có kết nối LiteLLM nên nó đã tự mở thẳng Cài đặt.
      await enableBaWorkbench(h)

      await expect(h.page.getByRole('button', { name: 'Nghiệp vụ' })).toBeVisible()
    } finally {
      await h.close()
    }
  })

  test('IPC ba:* bị từ chối khi cờ tắt, kể cả khi renderer gọi thẳng', async () => {
    const h = await launch()
    try {
      const result = await h.page.evaluate(async () => {
        const api = (
          window as unknown as { nexa: { invoke: (c: string, p?: unknown) => Promise<unknown> } }
        ).nexa
        return api.invoke('ba:knowledge:list', {})
      })
      // Ẩn nút trong sidebar chỉ là chuyện dễ hiểu; hàng rào thật nằm ở main process.
      expect(JSON.stringify(result)).toContain('VALIDATION_FAILED')
    } finally {
      await h.close()
    }
  })

  test('nhập tài liệu rồi trích xuất ra trang mã lỗi, kèm mã còn thiếu khai báo', async () => {
    const h = await launch()
    try {
      await configureLiteLlm(h)
      await enableBaWorkbench(h)

      await h.page.getByRole('button', { name: 'Nghiệp vụ' }).click()
      await h.page.getByRole('tab', { name: 'Tài liệu' }).click()

      await h.page.getByLabel('Tên tài liệu').fill('US-01 Đặt đơn')
      await h.page.getByRole('button', { name: 'Tạo tài liệu' }).click()

      await h.page
        .getByLabel('Nội dung tài liệu nguồn')
        .fill('# 1. Luồng đặt đơn\nKhách hàng chọn sản phẩm rồi xác nhận đơn.')
      await h.page.getByRole('button', { name: 'Trích xuất' }).click()

      await expect(h.page.getByRole('heading', { name: 'Trang mã lỗi' })).toBeVisible({
        timeout: 20_000,
      })
      // Khoanh vào chính trang mã lỗi: mã E001 còn xuất hiện ở danh sách item phía trên.
      const errorPage = h.page.getByLabel('Trang mã lỗi')
      await expect(errorPage.getByText('E001')).toBeVisible()
      await expect(errorPage).toContainText('Giỏ hàng trống')
      // Mã được nhắc trong luồng ngoại lệ nhưng chưa khai báo — thứ một bản tổng hợp bằng văn
      // xuôi sẽ im lặng bỏ qua.
      await expect(errorPage.getByRole('heading', { name: /chưa khai báo/ })).toBeVisible()
      await expect(errorPage.getByText('E404')).toBeVisible()

      // G2: chọn mẫu chuẩn do IT phân phối, rồi kiểm bản Markdown sinh từ chính mô hình đó.
      await h.page.getByLabel('Mẫu tài liệu').selectOption('us-standard')
      await expect(h.page.getByRole('heading', { name: 'Bản theo mẫu' })).toBeVisible()
      const rendered = h.page.getByLabel('Bản tài liệu theo mẫu')
      await expect(rendered).toContainText('Khách hàng đặt đơn')
      // Mẫu us-standard có mục Tác nhân bắt buộc mà tài liệu chưa có ⇒ phải báo, không giấu.
      await expect(h.page.getByText(/mục bắt buộc còn trống/)).toBeVisible()
    } finally {
      await h.close()
    }
  })

  /**
   * G3: chạy bộ luật, đọc báo cáo, áp dụng đúng một gợi ý.
   *
   * Ba điều test này khoanh vào, và cả ba đều là quyết định gốc chứ không phải chi tiết giao diện:
   * báo cáo nói rõ đã kiểm bộ luật nào và bao nhiêu luật; nó KHÔNG bao giờ nói tài liệu "đầy đủ";
   * và áp dụng là một thao tác của người dùng lên đúng một mục, xong thì phát hiện đó biến mất ở
   * lần chạy sau — chứ không phải hệ thống tự sửa rồi báo đã xong.
   */
  test('chạy bộ luật, báo cáo nói rõ đã kiểm gì, rồi áp dụng đúng một gợi ý', async () => {
    const h = await launch()
    try {
      await configureLiteLlm(h)
      await enableBaWorkbench(h)

      await h.page.getByRole('button', { name: 'Nghiệp vụ' }).click()
      await h.page.getByRole('tab', { name: 'Tài liệu' }).click()
      await h.page.getByLabel('Tên tài liệu').fill('US-02 Kiểm tra')
      await h.page.getByRole('button', { name: 'Tạo tài liệu' }).click()
      await h.page
        .getByLabel('Nội dung tài liệu nguồn')
        .fill('# 1. Luồng đặt đơn\nKhách hàng chọn sản phẩm rồi xác nhận đơn.')
      await h.page.getByRole('button', { name: 'Trích xuất' }).click()
      await expect(h.page.getByRole('heading', { name: 'Trang mã lỗi' })).toBeVisible({
        timeout: 20_000,
      })

      const review = h.page.getByLabel('Kiểm tra tài liệu')
      await review.getByRole('button', { name: 'Chạy kiểm tra' }).click()

      // Báo cáo phải nói đã kiểm BỘ LUẬT NÀO và bao nhiêu luật — con số "đạt" cần có đơn vị.
      await expect(review).toContainText('nexa-ba', { timeout: 20_000 })
      await expect(review).toContainText(/Đã kiểm \d+\/15 luật/)
      // Và không bao giờ tuyên bố tài liệu đầy đủ (ADR 0010).
      await expect(review).not.toContainText('đầy đủ')
      await expect(review).toContainText('không biết một yêu cầu nghiệp vụ chưa ai nghĩ tới')

      // Mã lỗi được nhắc trong luồng ngoại lệ nhưng chưa khai báo là một phát hiện phải sửa.
      await expect(review.locator('.ba-card').filter({ hasText: 'R-ERR-01' }).first()).toBeVisible()

      // Áp dụng cho MỘT phát hiện: use case chưa có luồng thay thế và chưa nói vì sao.
      const card = review.locator('.ba-card').filter({ hasText: 'R-UC-02' })
      await expect(card).toBeVisible()
      await card.getByRole('button', { name: 'Gợi ý câu chữ' }).click()
      // Model chỉ đóng góp câu chữ; các khoá đòi bỏ finding trong output của nó bị bỏ qua.
      await expect(card.getByLabel('Câu chữ thay thế cho R-UC-02')).toHaveValue(
        /chỉ có một đường duyệt/,
        { timeout: 20_000 },
      )
      await expect(card).toContainText('R-UC-02')

      await card.getByLabel('Ô cần sửa cho R-UC-02').selectOption('noAlternateReason')
      await card.getByRole('button', { name: 'Áp dụng cho mục này' }).click()

      // Chạy lại là một cú bấm có ý thức — báo cáo KHÔNG tự làm mới sau khi sửa.
      await expect(card).toBeVisible()
      await review.getByRole('button', { name: 'Chạy lại kiểm tra' }).click()
      await expect(review.locator('.ba-card').filter({ hasText: 'R-UC-02' })).toHaveCount(0, {
        timeout: 20_000,
      })
    } finally {
      await h.close()
    }
  })

  test('bộ mẫu chuẩn chỉ để xem — không có đường tạo hay sửa mẫu', async () => {
    const h = await launch()
    try {
      await enableBaWorkbench(h)
      await h.page.getByRole('button', { name: 'Nghiệp vụ' }).click()
      await h.page.getByRole('tab', { name: 'Mẫu' }).click()

      await expect(h.page.getByText('User Story chuẩn')).toBeVisible()
      await expect(h.page.getByText(/liên hệ IT/)).toBeVisible()
      // Quyền định nghĩa chuẩn thuộc về tổ chức, không thuộc từng máy (D12).
      await expect(h.page.getByRole('button', { name: /Tạo mẫu|Sửa mẫu|Xoá mẫu/ })).toHaveCount(0)
    } finally {
      await h.close()
    }
  })

  test('tri thức mới luôn ở trạng thái chờ xác nhận cho tới khi người dùng chốt', async () => {
    const h = await launch()
    try {
      // App chưa có kết nối LiteLLM nên nó đã tự mở thẳng Cài đặt.
      await enableBaWorkbench(h)
      await h.page.getByRole('button', { name: 'Nghiệp vụ' }).click()

      await h.page.getByLabel('Tiêu đề tri thức').fill('Ngưỡng miễn phí giao hàng')
      await h.page.getByLabel('Nội dung tri thức').fill('Đơn trên 500k miễn phí nội thành')
      await h.page.getByRole('button', { name: 'Thêm' }).click()

      // Khoanh vào đúng thẻ của mục vừa tạo: chữ "Chờ xác nhận" còn xuất hiện ở thống kê, ở
      // dropdown lọc và ở toast, nên tìm theo text trên cả trang là locator quá rộng.
      const card = h.page
        .locator('.ba-list .ba-card')
        .filter({ hasText: 'Ngưỡng miễn phí giao hàng' })
      await expect(card).toContainText('Chờ xác nhận')
      await card.getByRole('button', { name: 'Xác nhận' }).click()
      await expect(card).toContainText('Đã xác nhận')
    } finally {
      await h.close()
    }
  })

  test('sơ đồ kiến trúc: khai hệ thống, nối, kéo, phát lại luồng và giữ vị trí qua lần mở lại', async () => {
    const h = await launch()
    let userDataDir: string
    let coreTransform: string | null
    try {
      await enableBaWorkbench(h)
      await h.page.getByRole('button', { name: 'Nghiệp vụ' }).click()
      await h.page.getByRole('tab', { name: 'Kiến trúc' }).click()
      await expect(h.page.getByText('Chưa có hệ thống nào')).toBeVisible()

      for (const [name, group] of [
        ['Mobile Banking', 'channel'],
        ['API Gateway', 'integration'],
        ['Core T24', 'core'],
      ] as const) {
        await h.page.getByRole('button', { name: 'Thêm hệ thống' }).first().click()
        await h.page.getByLabel('Tên', { exact: true }).fill(name)
        await h.page.getByLabel('Nhóm', { exact: true }).selectOption(group)
        await h.page.getByRole('button', { name: 'Thêm', exact: true }).click()
        await expect(h.page.getByRole('button', { name: new RegExp(`^${name},`) })).toBeVisible()
      }

      for (const [from, to, protocol] of [
        ['Mobile Banking', 'API Gateway', 'REST'],
        ['API Gateway', 'Core T24', 'SOAP'],
      ] as const) {
        await h.page.getByRole('button', { name: 'Thêm kết nối' }).click()
        await h.page.getByLabel('Từ hệ thống').selectOption({ label: from })
        await h.page.getByLabel('Tới hệ thống').selectOption({ label: to })
        await h.page.getByLabel('Giao thức').fill(protocol)
        await h.page.getByRole('button', { name: 'Thêm', exact: true }).click()
        await expect(
          h.page.getByRole('button', { name: `Kết nối ${from} → ${to} · ${protocol}` }),
        ).toBeVisible()
      }

      // Kéo node Core T24 xuống dưới; vị trí được lưu khi thả.
      const core = h.page.getByRole('button', { name: 'Core T24, Core' })
      const before = await core.getAttribute('transform')
      const box = await core.boundingBox()
      if (box === null) throw new Error('node Core T24 không có kích thước')
      await h.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await h.page.mouse.down()
      await h.page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2 + 160, {
        steps: 8,
      })
      await h.page.mouse.up()
      await expect(core).not.toHaveAttribute('transform', before ?? '')
      coreTransform = await core.getAttribute('transform')

      // Luồng hai bước: bước 2 tự gợi ý kết nối đi tiếp từ API Gateway.
      await h.page.getByRole('button', { name: 'Đóng' }).click()
      await h.page.getByRole('button', { name: 'Tạo luồng' }).click()
      await h.page.getByLabel('Tên luồng').fill('Chuyển tiền')
      await h.page.getByRole('button', { name: 'Thêm bước' }).click()
      await h.page.getByLabel('Message của bước 1').fill('POST /transfers')
      await h.page.getByRole('button', { name: 'Thêm bước' }).click()
      await expect(h.page.getByLabel('Kết nối của bước 2')).toHaveValue(/.+/)
      await h.page.getByLabel('Message của bước 2').fill('debitAccount')
      await h.page.getByRole('button', { name: 'Tạo luồng' }).click()

      await h.page.getByRole('button', { name: 'Phát lại Chuyển tiền' }).click()
      const current = h.page.locator('.landscape-playback-current')
      await expect(current).toContainText('Bước 1 / 2')
      await expect(current).toContainText('Mobile Banking → API Gateway')
      await expect(h.page.locator('.landscape-node.is-dim')).toHaveCount(0)
      await h.page.keyboard.press('ArrowRight')
      await expect(current).toContainText('Bước 2 / 2')
      await expect(current).toContainText('debitAccount')
      // Tự chạy từ bước 1: sang bước cuối rồi tự dừng.
      await h.page.keyboard.press('ArrowLeft')
      await expect(current).toContainText('Bước 1 / 2')
      await h.page.getByRole('button', { name: 'Chạy', exact: true }).click()
      await expect(h.page.getByRole('button', { name: 'Tạm dừng' })).toBeVisible()
      await expect(current).toContainText('Bước 2 / 2', { timeout: 5_000 })
      await expect(h.page.getByRole('button', { name: 'Chạy', exact: true })).toBeVisible()
      await h.page.keyboard.press('Escape')
      await expect(h.page.getByRole('heading', { name: 'Luồng giao dịch' })).toBeVisible()

      // Kết nối đang được luồng dùng thì không xoá được.
      await h.page
        .getByRole('button', { name: 'Kết nối Mobile Banking → API Gateway · REST' })
        .click()
      await h.page.getByRole('button', { name: 'Xoá kết nối' }).click()
      await expect(h.page.getByText('Không xoá được kết nối.')).toBeVisible()
      await expect(
        h.page.getByRole('button', { name: 'Kết nối Mobile Banking → API Gateway · REST' }),
      ).toBeVisible()

      userDataDir = h.userDataDir
      await h.app.close()
      h.litellm.kill('SIGTERM')
    } catch (error) {
      await h.close()
      throw error
    }

    const second = await electron.launch({
      args: [DESKTOP, `--user-data-dir=${userDataDir}`, '--no-sandbox'],
      env: harnessEnvironment(),
    })
    try {
      const page = await second.firstWindow()
      await page.waitForLoadState('domcontentloaded')
      await page.getByRole('button', { name: 'Nghiệp vụ' }).click()
      await page.getByRole('tab', { name: 'Kiến trúc' }).click()
      await expect(page.getByRole('button', { name: 'Core T24, Core' })).toHaveAttribute(
        'transform',
        coreTransform ?? '',
      )
      await expect(page.getByRole('button', { name: 'Phát lại Chuyển tiền' })).toBeVisible()
    } finally {
      await second.close()
      rmSync(userDataDir, { recursive: true, force: true })
    }
  })
})

test.describe('E2E — nối Hôm nay, cam kết và hồ sơ (openspec connect-today-commitments-and-cases)', () => {
  async function createCase(h: Harness, title: string): Promise<void> {
    await h.page.getByRole('button', { name: 'Nghiệp vụ' }).click()
    await h.page.getByRole('tab', { name: 'Hồ sơ' }).click()
    await h.page.getByLabel('Tên hồ sơ').fill(title)
    await h.page.getByRole('button', { name: 'Tạo hồ sơ' }).click()
    await expect(h.page.getByRole('heading', { name: title, level: 3 })).toBeVisible()
  }

  async function openCase(h: Harness, title: string): Promise<void> {
    await h.page.getByRole('button', { name: 'Nghiệp vụ' }).click()
    await h.page.getByRole('tab', { name: 'Hồ sơ' }).click()
    await h.page
      .getByRole('list', { name: 'Danh sách hồ sơ' })
      .getByRole('button', { name: new RegExp(title) })
      .click()
    await expect(h.page.getByRole('heading', { name: title, level: 3 })).toBeVisible()
  }

  const caseWork = (h: Harness) => h.page.getByRole('region', { name: 'Công việc của hồ sơ' })

  test('hồ sơ → cam kết → Hôm nay → đúng hồ sơ → hoàn thành → mở lại → restart', async () => {
    const first = await launch()
    let userDataDir = first.userDataDir
    try {
      await enableBaWorkbench(first)
      await createCase(first, 'KYC Nguyễn Văn A')

      await caseWork(first).getByRole('button', { name: 'Thêm cam kết' }).click()
      await caseWork(first)
        .getByLabel(/Kết quả muốn đạt/)
        .fill('Bổ sung sao kê lương 3 tháng')
      await caseWork(first).getByRole('button', { name: 'Lưu cam kết' }).click()
      await expect(first.page.getByText('Đã tạo cam kết cho hồ sơ.')).toBeVisible()
      await expect(caseWork(first).getByRole('list', { name: 'Công việc đang mở' })).toContainText(
        'Bổ sung sao kê lương 3 tháng',
      )

      await first.page.getByRole('button', { name: 'Hôm nay' }).click()
      const briefing = first.page.getByRole('region', { name: 'Việc cần làm' })
      const item = briefing.locator('.today-briefing-item').filter({ hasText: 'Bổ sung sao kê' })
      await expect(item).toHaveCount(1)
      await item.getByRole('button', { name: 'Mở hồ sơ “KYC Nguyễn Văn A”' }).click()

      await expect(
        first.page.getByRole('heading', { name: 'KYC Nguyễn Văn A', level: 3 }),
      ).toBeVisible()
      await caseWork(first)
        .getByRole('list', { name: 'Công việc đang mở' })
        .getByRole('button', { name: 'Hoàn thành' })
        .click()
      await expect(first.page.getByText('Đã hoàn thành cam kết.')).toBeVisible()
      // Hoàn thành việc không đổi trạng thái hồ sơ.
      await expect(first.page.getByText(/bản nháp/).first()).toBeVisible()

      await first.page.getByRole('button', { name: '← Quay lại Hôm nay' }).click()
      await expect(briefing.getByText('Bổ sung sao kê lương 3 tháng')).toHaveCount(0)

      await openCase(first, 'KYC Nguyễn Văn A')
      await caseWork(first)
        .getByText(/Đã hoàn thành \(1\)/)
        .click()
      await caseWork(first).getByRole('button', { name: 'Mở lại' }).click()
      await expect(first.page.getByText('Đã mở lại cam kết.')).toBeVisible()

      await first.page.getByRole('button', { name: 'Hôm nay' }).click()
      await expect(item).toHaveCount(1)

      userDataDir = first.userDataDir
      await first.app.close()
      first.litellm.kill('SIGTERM')
    } catch (error) {
      await first.close()
      throw error
    }

    const second = await electron.launch({
      args: [DESKTOP, `--user-data-dir=${userDataDir}`, '--no-sandbox'],
      env: harnessEnvironment(),
    })
    try {
      const page = await second.firstWindow()
      await page.waitForLoadState('domcontentloaded')
      await page.getByRole('button', { name: 'Hôm nay' }).click()
      const item = page
        .getByRole('region', { name: 'Việc cần làm' })
        .locator('.today-briefing-item')
        .filter({ hasText: 'Bổ sung sao kê' })
      await item.getByRole('button', { name: 'Mở hồ sơ “KYC Nguyễn Văn A”' }).click()
      await expect(page.getByRole('heading', { name: 'KYC Nguyễn Văn A', level: 3 })).toBeVisible()
    } finally {
      await second.close()
      rmSync(userDataDir, { recursive: true, force: true })
    }
  })

  test('gắn/chuyển/gỡ, xoá hồ sơ giữ cam kết, huỷ bản nháp và tắt/bật tính năng', async () => {
    const h = await launch()
    try {
      await enableBaWorkbench(h)
      await createCase(h, 'Hồ sơ A')
      await createCase(h, 'Hồ sơ B')

      // Huỷ bản nháp không lưu gì.
      await caseWork(h).getByRole('button', { name: 'Thêm cam kết' }).click()
      await caseWork(h)
        .getByLabel(/Kết quả muốn đạt/)
        .fill('Bản nháp bị huỷ')
      await caseWork(h).getByRole('button', { name: 'Huỷ' }).click()
      await expect(caseWork(h).getByText('Hồ sơ chưa có công việc nào đang mở.')).toBeVisible()

      // Cam kết thường, tạo ở Mục tiêu.
      await h.page.getByRole('button', { name: 'Mục tiêu' }).click()
      await openCreateForm(h.page, 'Tạo cam kết mới', h.page.getByLabel(/Kết quả muốn đạt/))
      await h.page.getByLabel(/Kết quả muốn đạt/).fill('Gọi lại khách hàng')
      await h.page.getByRole('button', { name: 'Tạo cam kết', exact: true }).click()
      await expect(h.page.getByText('Đã tạo cam kết.')).toBeVisible()
      await expect(h.page.getByText('Bản nháp bị huỷ')).toHaveCount(0)

      // Gắn vào A.
      await openCase(h, 'Hồ sơ A')
      await caseWork(h).getByRole('button', { name: 'Gắn cam kết có sẵn' }).click()
      await caseWork(h).getByLabel('Cam kết').selectOption({ label: 'Gọi lại khách hàng' })
      await expect(caseWork(h).getByText(/Sẽ gắn vào hồ sơ “Hồ sơ A”/)).toBeVisible()
      await caseWork(h).getByRole('button', { name: 'Lưu liên kết' }).click()
      await expect(h.page.getByText('Đã gắn cam kết vào hồ sơ.')).toBeVisible()

      // Chuyển sang B: thấy hồ sơ cũ/mới trước khi lưu.
      await openCase(h, 'Hồ sơ B')
      await caseWork(h).getByRole('button', { name: 'Gắn cam kết có sẵn' }).click()
      await caseWork(h)
        .getByLabel('Cam kết')
        .selectOption({ label: 'Gọi lại khách hàng — đang ở “Hồ sơ A”' })
      await expect(
        caseWork(h).getByText('Sẽ chuyển từ hồ sơ “Hồ sơ A” sang “Hồ sơ B”.'),
      ).toBeVisible()
      await caseWork(h).getByRole('button', { name: 'Lưu liên kết' }).click()
      await expect(caseWork(h).getByRole('list', { name: 'Công việc đang mở' })).toContainText(
        'Gọi lại khách hàng',
      )
      await openCase(h, 'Hồ sơ A')
      await expect(caseWork(h).getByText('Hồ sơ chưa có công việc nào đang mở.')).toBeVisible()

      // Gỡ khỏi B: cam kết còn, nhãn nội bộ còn.
      await openCase(h, 'Hồ sơ B')
      await caseWork(h).getByRole('button', { name: 'Gỡ khỏi hồ sơ' }).click()
      await expect(h.page.getByText(/Đã gỡ cam kết khỏi hồ sơ/)).toBeVisible()
      await h.page.getByRole('button', { name: 'Mục tiêu' }).click()
      const card = h.page.locator('.goal-card').filter({ hasText: 'Gọi lại khách hàng' })
      await expect(card.getByText('Chỉ dùng nội bộ')).toBeVisible()
      await expect(card.getByText('Hồ sơ', { exact: true })).toHaveCount(0)

      // Gắn lại B rồi xoá B: hộp thoại nói cam kết được giữ; sau xoá cam kết vẫn còn.
      await openCase(h, 'Hồ sơ B')
      await caseWork(h).getByRole('button', { name: 'Gắn cam kết có sẵn' }).click()
      await caseWork(h).getByLabel('Cam kết').selectOption({ label: 'Gọi lại khách hàng' })
      await caseWork(h).getByRole('button', { name: 'Lưu liên kết' }).click()
      await expect(caseWork(h).getByRole('list', { name: 'Công việc đang mở' })).toContainText(
        'Gọi lại khách hàng',
      )
      await h.page.getByRole('button', { name: 'Xoá hồ sơ' }).click()
      const dialog = h.page.getByRole('alertdialog', { name: 'Xoá hồ sơ kiểm chứng từ?' })
      await expect(dialog).toContainText('1 cam kết liên kết được giữ lại')
      await dialog.getByRole('button', { name: 'Xoá hồ sơ' }).click()
      await expect(h.page.getByText('Đã xoá hồ sơ kiểm chứng từ.')).toBeVisible()

      await h.page.getByRole('button', { name: 'Mục tiêu' }).click()
      await expect(card).toBeVisible()
      await expect(card.getByText('Hồ sơ', { exact: true })).toHaveCount(0)

      // Gắn vào A rồi tắt tính năng: Mục tiêu bỏ metadata hồ sơ, quản lý cam kết vẫn được.
      await openCase(h, 'Hồ sơ A')
      await caseWork(h).getByRole('button', { name: 'Gắn cam kết có sẵn' }).click()
      await caseWork(h).getByLabel('Cam kết').selectOption({ label: 'Gọi lại khách hàng' })
      await caseWork(h).getByRole('button', { name: 'Lưu liên kết' }).click()
      await expect(h.page.getByText('Đã gắn cam kết vào hồ sơ.')).toBeVisible()

      await h.page.getByRole('button', { name: 'Cài đặt' }).click()
      await h.page.getByRole('tab', { name: 'Dữ liệu & quyền riêng tư' }).click()
      const toggle = h.page.getByLabel('Bật không gian Nghiệp vụ')
      await toggle.click()
      await expect(toggle).not.toBeChecked()
      await h.page.getByRole('button', { name: 'Quay lại hội thoại' }).click()
      await h.page.getByRole('button', { name: 'Mục tiêu' }).click()
      await expect(card).toBeVisible()
      await expect(card.getByText('Hồ sơ', { exact: true })).toHaveCount(0)

      // Bật lại: liên kết còn trong DB được tải lại, không sinh thêm cam kết.
      await h.page.getByRole('button', { name: 'Cài đặt' }).click()
      await h.page.getByRole('tab', { name: 'Dữ liệu & quyền riêng tư' }).click()
      await toggle.click()
      await expect(toggle).toBeChecked()
      await h.page.getByRole('button', { name: 'Quay lại hội thoại' }).click()
      await h.page.getByRole('button', { name: 'Mục tiêu' }).click()
      await expect(card.getByRole('button', { name: 'Hồ sơ A' })).toBeVisible()
      await expect(h.page.locator('.goal-card')).toHaveCount(1)
    } finally {
      await h.close()
    }
  })
})

/** Khởi chạy mock feed RSS và đọc cổng nó tự chọn. */
function startMockFeed(): Promise<{ proc: ChildProcessWithoutNullStreams; port: number }> {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, [join(ROOT, 'tests/fixtures/mock-feed-server.mjs')], {
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    const timer = setTimeout(() => reject(new Error('mock feed không khởi động')), 10_000)
    proc.stdout.setEncoding('utf8')
    proc.stdout.on('data', (chunk: string) => {
      const match = /LISTENING (\d+)/.exec(chunk)
      if (match?.[1] !== undefined) {
        clearTimeout(timer)
        resolve({ proc, port: Number(match[1]) })
      }
    })
    proc.on('error', reject)
  })
}

async function feedCounts(port: number): Promise<Record<string, number>> {
  const response = await fetch(`http://127.0.0.1:${String(port)}/counts`)
  return (await response.json()) as Record<string, number>
}

test.describe('E2E — công việc tự động (openspec add-startup-tasks)', () => {
  test('chạy ở lần mở app đầu trong ngày, mở lại thì dùng kết quả đã lưu, Hỏi tiếp mở hội thoại', async () => {
    const feed = await startMockFeed()
    const first = await launch()
    const relaunch = () =>
      electron.launch({
        args: [DESKTOP, `--user-data-dir=${first.userDataDir}`, '--no-sandbox'],
        env: harnessEnvironment(),
      })
    try {
      await configureLiteLlm(first)

      // Bật tính năng và tạo công việc. Lần mở app này cờ còn tắt, nên chưa có gì chạy.
      await first.page.getByRole('tab', { name: 'Công việc tự động' }).click()
      const toggle = first.page.getByLabel('Bật công việc tự động')
      await toggle.click()
      await expect(toggle).toBeChecked()
      await first.page.getByPlaceholder('Ví dụ: Tin AI nổi bật hôm qua').fill('Tin AI hôm qua')
      await first.page
        .getByPlaceholder(/example\.com\/feed/)
        .fill(
          `http://127.0.0.1:${String(feed.port)}/ai.xml\nhttp://127.0.0.1:${String(feed.port)}/broken`,
        )
      await first.page.getByRole('button', { name: 'Tạo công việc' }).click()
      await expect(first.page.getByText('Đã tạo công việc.')).toBeVisible()
      expect(await feedCounts(feed.port)).toEqual({})
      await first.app.close()

      // Mở lại: công việc chạy sau khi cửa sổ hiện, thẻ Hôm nay có kết quả do code chọn.
      const second = await relaunch()
      try {
        const page = await second.firstWindow()
        const card = page.getByRole('region', { name: 'Tin AI hôm qua' })
        await expect(card.getByRole('heading', { name: 'Tin nổi bật' })).toBeVisible({
          timeout: 30_000,
        })
        await expect(card.getByText('Tóm tắt tin AI từ mock (news.example)')).toBeVisible()
        await expect(
          card.getByText(/Không tải được 127\.0\.0\.1: máy chủ trả lỗi \(503\)/),
        ).toBeVisible()
        await card.getByText('1 bài đã tổng hợp').click()
        await expect(card.getByRole('link', { name: 'Bài AI hôm qua' })).toBeVisible()
        await expect(card.getByText('Bài AI hôm nay')).toHaveCount(0)
        expect(await feedCounts(feed.port)).toEqual({ '/ai.xml': 1, '/broken': 1 })

        // Hỏi tiếp: hội thoại mới có sẵn tóm tắt và danh sách bài.
        await card.getByRole('button', { name: 'Hỏi tiếp' }).click()
        await expect(
          page.locator('.message-assistant').getByText(/Tóm tắt tin AI từ mock/),
        ).toBeVisible({
          timeout: 15_000,
        })
        await expect(
          page.locator('.message-assistant').getByRole('link', { name: 'Bài AI hôm qua' }),
        ).toBeVisible()
      } finally {
        await second.close()
      }

      // Mở lần ba cùng ngày: không tải feed lại, thẻ vẫn hiện kết quả đã lưu.
      const third = await relaunch()
      try {
        const page = await third.firstWindow()
        const card = page.getByRole('region', { name: 'Tin AI hôm qua' })
        await expect(card.getByText('Tóm tắt tin AI từ mock (news.example)')).toBeVisible({
          timeout: 20_000,
        })
        expect(await feedCounts(feed.port)).toEqual({ '/ai.xml': 1, '/broken': 1 })
      } finally {
        await third.close()
      }
    } finally {
      await first.close()
      feed.proc.kill('SIGTERM')
    }
  })
})

test.describe('E2E — không gian Tự học (add-learning-space)', () => {
  test('cờ tắt: không có đích Tự học và IPC learning:* bị từ chối', async () => {
    const h = await launch()
    try {
      await expect(h.page.getByRole('button', { name: 'Tự học' })).toHaveCount(0)
      const result = await h.page.evaluate(async () => {
        const api = (
          window as unknown as { nexa: { invoke: (c: string, p?: unknown) => Promise<unknown> } }
        ).nexa
        return api.invoke('learning:list', {})
      })
      expect(JSON.stringify(result)).toContain('VALIDATION_FAILED')
    } finally {
      await h.close()
    }
  })

  /** `NEXA_CAPTURE_VISUALS=<dir>` chụp từng màn hình Tự học để rà giao diện bằng mắt. */
  const snap = async (h: Harness, name: string): Promise<void> => {
    const dir = process.env['NEXA_CAPTURE_VISUALS']
    if (dir === undefined || dir === '') return
    mkdirSync(dir, { recursive: true })
    await h.page.screenshot({ path: join(dir, `learning-${name}.png`), fullPage: true })
  }

  test('tạo lộ trình từ chủ đề, duyệt bản nháp, lưu, thấy dòng trên Hôm nay và ôn một thẻ', async () => {
    const h = await launch()
    try {
      await configureLiteLlm(h)
      await h.page.getByRole('tab', { name: 'Dữ liệu & quyền riêng tư' }).click()
      const toggle = h.page.getByLabel('Bật không gian Tự học')
      await toggle.click()
      await expect(toggle).toBeChecked()
      await h.page.getByRole('button', { name: 'Quay lại hội thoại' }).click()

      await h.page.getByRole('button', { name: 'Tự học' }).click()
      await h.page.getByLabel('Tên lộ trình').fill('Kiến trúc event-driven')
      await h.page.getByRole('button', { name: 'Tạo và thêm nguồn' }).click()

      await h.page.getByLabel('Chủ đề muốn học').fill('Kiến trúc event-driven')
      await h.page.getByRole('button', { name: 'Thêm nguồn' }).click()
      await expect(h.page.getByLabel('Danh sách nguồn')).toContainText('Kiến trúc event-driven')

      await snap(h, 'path-sources')
      await h.page.getByRole('button', { name: 'Soạn lộ trình' }).click()
      await expect(h.page.getByText('Bản nháp — chưa lưu')).toBeVisible({ timeout: 20_000 })
      await expect(h.page.getByText('Model soạn — chưa đối chiếu nguồn')).toBeVisible()
      await snap(h, 'draft')
      await h.page.getByRole('button', { name: 'Lưu lộ trình' }).click()

      await expect(h.page.getByRole('heading', { name: 'Bài học' })).toBeVisible()
      await expect(h.page.getByText('Sự kiện và người tiêu thụ')).toBeVisible()
      await snap(h, 'path-lessons')
      await h.page.getByRole('button', { name: 'Tất cả lộ trình' }).click()
      await snap(h, 'list')

      await h.page.getByRole('button', { name: 'Hôm nay' }).click()
      const line = h.page.getByLabel('Ôn tập hôm nay')
      await expect(line).toContainText('Ôn tập hôm nay: 1 thẻ')
      // Dòng nhắc chỉ có số đếm — không lộ nội dung thẻ ra Hôm nay.
      await expect(line).not.toContainText('Sự kiện mô tả')
      await snap(h, 'today')
      await line.getByRole('button', { name: 'Bắt đầu ôn' }).click()

      await expect(h.page.getByText('Sự kiện mô tả điều gì?')).toBeVisible()
      await h.page.getByRole('button', { name: 'Lật đáp án' }).click()
      await expect(h.page.getByText('Điều đã xảy ra.')).toBeVisible()
      await snap(h, 'review')
      await h.page.getByRole('button', { name: 'Được', exact: true }).click()
      await expect(h.page.getByText('Xong phiên ôn hôm nay')).toBeVisible()

      await h.page.getByRole('button', { name: 'Hôm nay' }).click()
      await expect(h.page.getByLabel('Ôn tập hôm nay')).toHaveCount(0)
    } finally {
      await h.close()
    }
  })
})
