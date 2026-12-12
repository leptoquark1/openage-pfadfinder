import { COLORS } from '../theme.js';
import { CELL_SIZE } from '../world/world.js';
import { GITHUB_USER, REPO_NAME } from './RepoLink.js';

type Glyph = readonly [string, string, string, string, string];

const GLYPHS = {
  P: ['1110', '1001', '1110', '1000', '1000'],
  F: ['1111', '1000', '1110', '1000', '1000'],
  A: ['0110', '1001', '1111', '1001', '1001'],
  D: ['1110', '1001', '1001', '1001', '1110'],
  I: ['111', '010', '010', '010', '111'],
  N: ['1001', '1101', '1011', '1001', '1001'],
  E: ['1111', '1000', '1110', '1000', '1111'],
  R: ['1110', '1001', '1110', '1010', '1001'],
} as const satisfies Record<string, Glyph>;

const TITLE: readonly (keyof typeof GLYPHS)[] = ['P', 'F', 'A', 'D', 'F', 'I', 'N', 'D', 'E', 'R'];
const TITLE_PIXEL_SIZE = CELL_SIZE / 2;
const TITLE_TOP_CELLS = 1;
const TITLE_ALPHA = 0.07;
const TITLE_HIGHLIGHT_LETTER_COUNT = 1;
const CREDITS = `${GITHUB_USER} / ${REPO_NAME}`;
const CREDITS_GAP = CELL_SIZE / 2;
const CREDITS_ALPHA = 0.3;
const CREDITS_FONT = '12px ui-monospace, monospace';

const titlePixelColumns = TITLE.reduce((columns, letter) => columns + GLYPHS[letter][0].length + 1, -1);

export function drawCanvasTitle(ctx: CanvasRenderingContext2D, width: number): void {
  const titleWidth = titlePixelColumns * TITLE_PIXEL_SIZE;
  if (titleWidth > width - 2 * CELL_SIZE) {
    return;
  }
  const left = Math.round((width - titleWidth) / 2 / CELL_SIZE) * CELL_SIZE;
  const top = TITLE_TOP_CELLS * CELL_SIZE;

  ctx.save();
  ctx.globalAlpha = TITLE_ALPHA;
  let column = 0;
  TITLE.forEach((letter, index) => {
    const rows = GLYPHS[letter];
    ctx.fillStyle = index < TITLE_HIGHLIGHT_LETTER_COUNT ? COLORS.secondary : COLORS.primary;
    rows.forEach((row, rowIndex) => {
      [...row].forEach((bit, bitIndex) => {
        if (bit === '1') {
          ctx.fillRect(
            left + (column + bitIndex) * TITLE_PIXEL_SIZE + 1,
            top + rowIndex * TITLE_PIXEL_SIZE + 1,
            TITLE_PIXEL_SIZE - 2,
            TITLE_PIXEL_SIZE - 2,
          );
        }
      });
    });
    column += rows[0].length + 1;
  });

  ctx.globalAlpha = CREDITS_ALPHA;
  ctx.fillStyle = COLORS.textSecondary;
  ctx.font = CREDITS_FONT;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(CREDITS, left + titleWidth / 2, top + 5 * TITLE_PIXEL_SIZE + CREDITS_GAP);
  ctx.restore();
}
