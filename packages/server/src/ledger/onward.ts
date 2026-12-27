import type { PageLanguage } from './words.ts';

/**
 * The section at the foot of the page that sends a reader on to other work by
 * the same studio: three cards, the first of them large, then one line with
 * everything else. It says nothing about the record, so nothing here is checked
 * against it.
 *
 * Every product site of the studio carries the same section. The words are held
 * to every language the page is published in, so a card added in one language
 * and not the other fails to compile.
 */

interface CardWords {
  readonly label: string;
  readonly hook: string;
  readonly text: string;
  readonly link: string;
}

interface Card {
  /** The picture, committed under `onward/` and copied out by the build. */
  readonly picture: string;
  readonly href: Readonly<Record<PageLanguage, string>>;
  /** Whether the address has a page in Welsh. If not, the Welsh link says so. */
  readonly hasWelsh: boolean;
  readonly words: Readonly<Record<PageLanguage, CardWords>>;
}

const book = 'https://coworker.async-digital.com/';
const iris = 'https://nashy.solutions/solutions/iris/';
const serendor = 'https://serendor.async-digital.com/';

const cards: readonly Card[] = [
  {
    picture: 'onward/serendor.jpg',
    href: { en: serendor, cy: serendor },
    hasWelsh: false,
    words: {
      en: {
        label: 'Serendor. For Apple Vision Pro and Mac, coming&nbsp;soon',
        hook: 'Your AI agent needs a yes, and you are away from your Mac',
        text: 'A portal opens on your headset with the question. You answer, the portal closes, and your agent carries on.',
        link: 'Watch the Serendor film',
      },
      cy: {
        label: 'Serendor. Ar gyfer Apple Vision Pro a Mac, yn dod yn&nbsp;fuan',
        hook: 'Mae angen ateb ar eich asiant AI, ac rydych chi i ffwrdd o’ch Mac',
        text: 'Mae porth yn agor ar eich penset gyda’r cwestiwn. Rydych chi’n ateb, mae’r porth yn cau, ac mae eich asiant yn bwrw ymlaen.',
        link: 'Gwylio ffilm Serendor',
      },
    },
  },
  {
    picture: 'onward/mastering-the-ai-coworker.jpg',
    href: { en: book, cy: `${book}index.cy.html` },
    hasWelsh: true,
    words: {
      en: {
        label: 'Mastering the AI Coworker. A book by Rob Nash, out&nbsp;now',
        hook: 'A coworker needs an environment, not a better prompt',
        text: 'Twenty-five chapters on running an AI coworker, from a working system that ships software.',
        link: 'See the book',
      },
      cy: {
        label:
          '<span lang="en">Mastering the AI Coworker</span>. Llyfr gan Rob Nash, ar gael&nbsp;nawr',
        hook: 'Mae angen amgylchedd ar gydweithiwr, nid prompt gwell',
        text: 'Pum pennod ar hugain am redeg cydweithiwr AI, o system fyw sy’n cyflenwi meddalwedd.',
        link: 'Gweld y llyfr',
      },
    },
  },
  {
    picture: 'onward/iris.jpg',
    href: { en: iris, cy: iris },
    hasWelsh: false,
    words: {
      en: {
        label: 'Iris. Swift package, open source',
        hook: 'Six links in under a second. One screen.',
        text: 'Iris routes deep links in SwiftUI, even when they all arrive at once. Fire the six links yourself.',
        link: 'Try Iris',
      },
      cy: {
        label: 'Iris. Pecyn Swift, cod agored',
        hook: 'Chwe dolen mewn llai nag eiliad. Un sgrin.',
        text: 'Mae Iris yn llywio dolenni dwfn yn SwiftUI, hyd yn oed pan fyddan nhw i gyd yn cyrraedd ar unwaith. Taniwch y chwe dolen eich hun.',
        link: 'Rhoi cynnig ar Iris',
      },
    },
  },
];

const everything = 'https://products.async-digital.com/';
const experiments = 'https://experiments.async-digital.com/';
const lessons = 'https://lessons.async-digital.com/';

const heading = {
  en: 'There’s more <em>to see</em>',
  cy: 'Mae <em>mwy i’w weld</em>',
} as const satisfies Record<PageLanguage, string>;

const more = {
  en: `Seen those? Here is <a href="${everything}">everything we make</a>, the <a href="${experiments}">experiments</a> we run to find something out, and the <a href="${lessons}">lessons</a> from projects that stopped.`,
  cy: `Wedi gweld y rheini? Dyma <a href="${everything}" hreflang="en">bopeth rydyn ni’n ei greu</a>, yr <a href="${experiments}" hreflang="en">arbrofion</a> rydyn ni’n eu cynnal i ddysgu rhywbeth, a’r <a href="${lessons}" hreflang="en">gwersi</a> o brosiectau a ddaeth i ben. Mae’r tair tudalen yn Saesneg.`,
} as const satisfies Record<PageLanguage, string>;

/** The pictures the section shows, for the build to copy beside the page. */
export const onwardPictures: readonly string[] = cards.map(
  (card) => card.picture,
);

/** Every address the section links, in every language. */
export const onwardAddresses: readonly string[] = [
  ...cards.flatMap((card) => Object.values(card.href)),
  everything,
  experiments,
  lessons,
];

function cardHtml(card: Card, language: PageLanguage): string {
  const words = card.words[language];
  const english = language === 'cy' && !card.hasWelsh;
  return `<li>
<img src="${card.picture}" alt="" width="1280" height="661" loading="lazy">
<div>
<p class="onward-label">${words.label}</p>
<h3>${words.hook}</h3>
<p>${words.text}</p>
<a href="${card.href[language]}"${english ? ' hreflang="en"' : ''}>${words.link}${english ? ' (Saesneg)' : ''}&nbsp;↗</a>
</div>
</li>`;
}

export function onwardSection(language: PageLanguage): string {
  return `<section class="onward" aria-labelledby="onward">
<h2 id="onward">${heading[language]}</h2>
<ul>
${cards.map((card) => cardHtml(card, language)).join('\n')}
</ul>
<p class="onward-more">${more[language]}</p>
</section>`;
}

/** The section's rules, which the page adds to its own. The whole card is the link. */
export const onwardStyle = `.onward { margin-top: 4rem; padding-top: 3rem; border-top: 1px solid var(--border); overflow-wrap: break-word; }
.onward h2 { margin: 0 0 1.75rem; font-size: clamp(1.9rem, 5vw, 2.6rem); line-height: 1.1; letter-spacing: -0.025em; }
.onward h2 em { font-style: normal; color: var(--primary); }
.onward ul { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1.25rem; }
.onward li { position: relative; display: flex; flex-direction: column; border: 1px solid var(--border); border-radius: 24px; background: var(--surface); overflow: hidden; }
.onward li:hover { border-color: var(--muted); }
.onward img { display: block; width: 100%; height: auto; aspect-ratio: 1280 / 661; object-fit: cover; }
.onward li > div { display: flex; flex-direction: column; flex: 1; padding: 1.25rem 1.5rem 0.875rem; }
.onward li p { margin: 0; color: var(--muted); text-wrap: pretty; }
.onward li .onward-label { font-size: 0.9375rem; font-weight: 600; color: var(--primary); }
.onward h3 { margin: 0.5rem 0; font-size: 1.375rem; line-height: 1.2; letter-spacing: -0.02em; text-wrap: balance; }
.onward li a { width: fit-content; min-height: 44px; margin-top: auto; padding: 0.875rem 0 0.375rem; font-weight: 600; color: var(--ink); text-decoration-color: var(--primary); }
.onward li a::after { content: ""; position: absolute; inset: 0; border-radius: 24px; }
.onward li a:focus-visible { outline: none; }
.onward li a:focus-visible::after { outline: 3px solid var(--ink); outline-offset: -5px; }
.onward-more { margin: 1.75rem 0 0; max-width: 64ch; color: var(--muted); }
@media (min-width: 861px) {
  .onward li:first-child { grid-column: 1 / -1; display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); }
  .onward li:first-child img { height: 100%; }
  .onward li:first-child > div { align-self: center; }
  .onward li:first-child h3 { font-size: 1.625rem; }
}
@media (max-width: 640px) {
  .onward ul { grid-template-columns: minmax(0, 1fr); }
}`;
