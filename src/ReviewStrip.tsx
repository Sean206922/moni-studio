import type { Proposal } from './coauthor'
import type { Session } from './session'
import { t } from '../shared/text'

/** Above the bar numbers: where the drafts are. A click plays that section over and over. */
export function ReviewStrip({ session, proposal, zoom, width }: { session: Session; proposal: Proposal; zoom: number; width: number }) {
  const { sections, section } = session.ai
  return (
    <div className="review-strip" role="group" aria-label={t('改动的段落')} style={{ width }}>
      {sections.map((one) => {
        const isHeard = one.startBar === section?.startBar
        const shared = one.ids.filter((id) => sections.some((other) => other !== one && other.ids.includes(id))).length
        return (
          <button
            key={one.startBar}
            aria-pressed={isHeard}
            aria-label={t('{0}，{1} 处改动', one.title, one.ids.length)}
            data-hint={t('{0}　{1} 处改动，{2} 条轨道　{3}{4}', one.title, one.ids.length, one.tracks, isHeard ? t('点击回到全部') : t('点击循环播放'), shared > 0 && proposal.drafts.length > 0 ? t('　{0} 处也用在其他段落，会一起决定', shared) : '')}
            style={{ left: (one.startBar - 1) * zoom, width: Math.max(16, one.bars * zoom - 2) }}
            onClick={() => session.ai.listen(isHeard ? null : one)}
          >
            {t('{0} 处改动', one.ids.length)}
          </button>
        )
      })}
    </div>
  )
}
