import { describe, expect, it } from 'vitest'
import { clipText, htmlToText } from './html-text.js'

describe('htmlToText', () => {
  it('bỏ thẻ, script và style, giữ xuống dòng của đoạn', () => {
    expect(
      htmlToText(
        '<style>p{}</style><p>Chào <b>anh</b>,</p><script>alert(1)</script><p>Họp lúc 9h</p>',
      ),
    ).toBe('Chào anh ,\nHọp lúc 9h')
  })

  it('giải mã entity thường gặp và entity số', () => {
    expect(htmlToText('A &amp; B &lt;3&gt; &#273;&#x1ea1;i&nbsp;h&#7885;c')).toBe(
      'A & B <3> đại học',
    )
  })

  it('không đụng entity lạ', () => {
    expect(htmlToText('&khongco;')).toBe('&khongco;')
  })
})

describe('clipText', () => {
  it('giữ nguyên text ngắn và đánh dấu text bị cắt', () => {
    expect(clipText('abc', 5)).toBe('abc')
    expect(clipText('abcdef', 3)).toBe('abc…(đã cắt, còn 3 ký tự)')
  })
})
