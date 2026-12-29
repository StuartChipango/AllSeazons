// The promo's look, picked on the Promos page: its sticker (Santa and the
// elf, a discount sticker, a mascot, New Year, Easter, birthday… or none)
// and its tag colour. A live tag on top shows it as the website will.
import { esc } from '../lib.js';
import { STICKERS, STICKER_GROUPS, TAG_COLOURS, stickerUrl, hasNumber, stickerColour, fillStickerNumbers } from '../promo-stickers.js';

const SANTA = new URL('../../img/promo/santa.svg', import.meta.url).href;

// The tag as the website shows it: the sticker over the left end of a
// tilted pill in the promo's colour. sample = the number shown on stickers
// that carry the promo's saving ("25%").
export function lookTagHtml(look, label, sample = '25%') {
  const c = TAG_COLOURS[look.colour] || TAG_COLOURS.red;
  let img = '';
  if (look.sticker === 'christmas') img = `<img class="promo-face" src="${SANTA}" alt="">`;
  else if (STICKERS[look.sticker]) {
    img = `<img class="promo-face sticker s-${esc(look.sticker)}" src="${esc(stickerUrl(look.sticker, true))}" alt=""${hasNumber(look.sticker) && sample ? ` data-sticker="${esc(look.sticker)}" data-num="${esc(sample)}"` : ''}>`;
  }
  return `<span class="promo-preview" style="--tag-bg:${c.bg};--tag-fg:${c.fg}">${img}<span>${esc(label || 'Promo')}</span></span>`;
}

function stickerBtn(name, current, src, title) {
  const num = hasNumber(name) ? ' data-sticker="' + esc(name) + '" data-num="25%"' : '';
  return `<button type="button" class="look-sticker ${current === name ? 'on' : ''}" data-pick="${esc(name)}" title="${esc(title)}" aria-label="${esc(title)}" aria-pressed="${current === name}">${src ? `<img src="${esc(src)}" alt=""${num}>` : '<span>No sticker</span>'}</button>`;
}

export function lookPickerHtml(look, label) {
  const groups = STICKER_GROUPS.map((g) => `
    <div class="look-group"><h4>${esc(g.label)}</h4><div class="look-grid">
      ${Object.entries(STICKERS).filter(([, s]) => s.group === g.id).map(([name, s]) => stickerBtn(name, look.sticker, stickerUrl(name, true), s.label)).join('')}
    </div></div>`).join('');
  return `
    <div class="look-picker">
      <div class="look-live">${lookTagHtml(look, label)}</div>
      <div class="look-group"><h4>Christmas or none</h4><div class="look-grid">
        ${stickerBtn('christmas', look.sticker, SANTA, 'Santa and the elf')}
        ${stickerBtn('none', look.sticker, '', 'No sticker')}
      </div></div>
      ${groups}
      <div class="look-group"><h4>Tag colour</h4><div class="look-colours">
        ${Object.entries(TAG_COLOURS).map(([k, c]) => `<button type="button" class="look-colour ${look.colour === k ? 'on' : ''}" data-colour="${k}" style="--c:${c.bg};--f:${c.fg}" aria-pressed="${look.colour === k}">${esc(c.name)}</button>`).join('')}
      </div></div>
      <p class="sub look-note">Stickers with a number show each toy's own saving, such as 25% or K30.</p>
    </div>`;
}

// look: { sticker, colour }, changed in place. Picking a sticker also picks
// its usual colour; the colour can then be changed.
export function wireLookPicker(box, look, getLabel, onChange = () => {}) {
  const redraw = () => {
    box.querySelector('.look-live').innerHTML = lookTagHtml(look, getLabel());
    box.querySelectorAll('.look-sticker').forEach((b) => { b.classList.toggle('on', b.dataset.pick === look.sticker); b.setAttribute('aria-pressed', b.dataset.pick === look.sticker); });
    box.querySelectorAll('.look-colour').forEach((b) => { b.classList.toggle('on', b.dataset.colour === look.colour); b.setAttribute('aria-pressed', b.dataset.colour === look.colour); });
    fillStickerNumbers(box);
    onChange(look);
  };
  box.querySelectorAll('.look-sticker').forEach((b) => b.onclick = () => { look.sticker = b.dataset.pick; look.colour = stickerColour(look.sticker); redraw(); });
  box.querySelectorAll('.look-colour').forEach((b) => b.onclick = () => { look.colour = b.dataset.colour; redraw(); });
  fillStickerNumbers(box);
  return redraw;
}
