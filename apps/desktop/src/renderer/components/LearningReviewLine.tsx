import { useEffect, useState } from 'react'
import { api } from '../bridge.js'
import { UiIcon } from './UiIcon.js'
import { todayReviewLine } from './learning-ui.js'

/**
 * Dòng "Ôn tập hôm nay" trên Hôm nay (D7). Chỉ số đếm, không nội dung thẻ; 0 thẻ thì không hiện
 * gì. Lỗi tải nuốt im lặng: một dòng nhắc không đáng làm Hôm nay hiện lỗi.
 */
export function LearningReviewLine(props: { onOpenReview: () => void }): React.JSX.Element | null {
  const [count, setCount] = useState(0)

  useEffect(() => {
    let alive = true
    void api.learning
      .dueCount()
      .then((result) => {
        if (alive) setCount(result.count)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])

  const line = todayReviewLine(count)
  if (line === null) return null
  return (
    <section className="today-card learning-review-line" aria-label="Ôn tập hôm nay">
      <UiIcon name="cap" />
      <strong>{line}</strong>
      <button type="button" className="btn btn-small btn-primary" onClick={props.onOpenReview}>
        Bắt đầu ôn
      </button>
    </section>
  )
}
