// Handel-Link zu DGDG. Sammlungen, die dort fehlen, bekommen keinen Link.
import { t } from './i18n.js';
import { DGDG, dgdgLink } from './dgdg.js';
export const handeln = (cid, klein = false, token = null) => DGDG[cid]
  ? `<a class="${klein ? 'handeln-klein' : 'knopf handeln'}" href="${dgdgLink(cid, token)}" target="_blank" rel="noopener">${klein ? 'DGDG ↗' : t('Auf DGDG handeln') + ' ↗'}</a>` : '';
