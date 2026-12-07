/** 16×16 pixel pilot portrait, drawn from a tiny character grid so it stays crisp when warped. */
const GRID = [
  '................',
  '.....WWWWWW.....',
  '....WwwwwwwW....',
  '...WwwwwwwwwW...',
  '...WwVVVVVVwW...',
  '...WVvVVVVvVW...',
  '...WVvvvvvvVW...',
  '...WwVSSSSVwW...',
  '....WSsSSsSW....',
  '....WSSSSSSW....',
  '.....WMMMMW.....',
  '..GGGGooooGGGG..',
  '.GGgGGoooGGGgGG.',
  '.GgGGGGGGGGGGgG.',
  '.GGGGGGGGGGGGGG.',
  '.GGGGGGGGGGGGGG.',
];

export interface PilotSuit { name: string; suit: string; suitDark: string; helmet: string }
export const SUITS: PilotSuit[] = [
  { name: 'Olive', suit: '#6a8454', suitDark: '#4d6240', helmet: '#e8ecee' },
  { name: 'Desert', suit: '#b59a62', suitDark: '#8c7544', helmet: '#f1e6d0' },
  { name: 'Navy', suit: '#46618a', suitDark: '#304766', helmet: '#d6e2f0' },
  { name: 'Crimson', suit: '#a8483c', suitDark: '#7b3028', helmet: '#f0dede' },
];

export function drawPilot(canvas: HTMLCanvasElement, suit: PilotSuit): void {
  const c = canvas.getContext('2d');
  if (!c) return;
  c.imageSmoothingEnabled = false;
  c.clearRect(0, 0, canvas.width, canvas.height);
  const s = canvas.width / 16;
  const colors: Record<string, string> = {
    W: '#9aa6ab', w: suit.helmet, V: '#17313a', v: '#2c6070', S: '#d9a37a', s: '#b57f5c', M: '#2b2b2b', G: suit.suit, g: suit.suitDark, o: '#d8d8c8',
  };
  GRID.forEach((row, y) => [...row].forEach((ch, x) => {
    if (ch === '.') return;
    c.fillStyle = colors[ch] ?? '#f0f';
    c.fillRect(Math.floor(x * s), Math.floor(y * s), Math.ceil(s), Math.ceil(s));
  }));
}
