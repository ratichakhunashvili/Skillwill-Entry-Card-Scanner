/** Fictional student cards drawn to the real card layout. Fictional names and numbers only. */
import { DOT_FONT } from '../ocr/dots';

export interface StudentCard {
  id: string;
  name: string;
  program: string[];
  left: string;
  right: string;
}

export interface SceneOptions {
  /** Card size relative to the default guide. */
  scale?: number;
  /** Offset in fractions of the upright frame. */
  dx?: number;
  dy?: number;
  /** Small rotation of the card in degrees. */
  tilt?: number;
  blur?: number;
  glare?: boolean;
  /** Camera mounted on its side: the whole scene is turned in the delivered frame. */
  mounted?: 0 | 90 | 180 | 270;
  /** How the numbers on the back are printed. */
  print?: PrintStyle;
  /** Darkens the whole picture, as an underexposed camera does: 1 is normal. */
  light?: number;
  /** Colour under the card; pale unless given. */
  desk?: string;
}

const FONT = "'Noto Sans Georgian Variable', Sylfaen, sans-serif";

function code(facility: number, number: number): { left: string; right: string } {
  return {
    left: String(facility * 65536 + number).padStart(10, '0'),
    right: `${String(facility).padStart(3, '0')},${String(number).padStart(5, '0')}`,
  };
}

const card = (id: string, name: string, program: string[], codes: { left: string; right: string }): StudentCard =>
  ({ id, name, program, ...codes });

const ACCOUNTING = ['ბუღალტრული აღრიცხვა'];
const TESTING = ['პროგრამული უზრუნველყოფის', 'ტესტირება'];
const DEVELOPING = ['პროგრამული უზრუნველყოფის', 'დეველოპინგი'];
const AI_TOOLS = ['ხელოვნური ინტელექტის', 'ინსტრუმენტები'];
const NETWORKS = ['კომპიუტერული ქსელი და', 'სისტემები'];
const INFRA = ['IT ინფრასტრუქტურის მართვა'];
const PROJECTS = ['IT პროექტების მართვა'];
const FRONTEND = ['Front-end პროგრამირება'];
const ANALYTICS = ['მონაცემთა ანალიტიკა'];
const MARKETING = ['ციფრული მარკეტინგი'];
const MEDSKILL = ['MedSkill'];

export const CARDS: StudentCard[] = [
  card('match', 'ნინო ბერიძე', ACCOUNTING, code(7, 42)),
  card('wrapped', 'გიორგი კაპანაძე', TESTING, { left: '0000123456', right: '007,00042' }),
  card('hyphen', 'მარიამ\nჯავახიშვილი-წერეთელი', FRONTEND, code(188, 24910)),
  card('missing', 'გიორგი ტაბიძე', MARKETING, { left: '000045879', right: '007,00042' }),
  card('s01', 'ანა გელაშვილი', MARKETING, code(12, 30871)),
  card('s02', 'დავით წიკლაური', INFRA, code(201, 5096)),
  card('s03', 'სალომე ლომიძე', ANALYTICS, code(34, 61508)),
  card('s04', 'ირაკლი ხუციშვილი', PROJECTS, code(99, 17263)),
  card('s05', 'ქეთევან ნოზაძე', NETWORKS, code(143, 48090)),
  card('s06', 'ზურაბ ფირცხალავა', DEVELOPING, code(56, 9871)),
  card('s07', 'ეკატერინე\nშენგელია', ACCOUNTING, code(250, 33333)),
  card('s08', 'ნიკოლოზ ტაბატაძე', MEDSKILL, code(8, 64001)),
  card('s09', 'თამარ ობოლაძე', AI_TOOLS, code(77, 21984)),
  card('s10', 'ალექსანდრე\nჟორჟოლიანი', FRONTEND, code(161, 7450)),
  card('s11', 'ელენე ყიფიანი', TESTING, code(3, 58219)),
  card('s12', 'ვახტანგ ძნელაძე', INFRA, code(222, 40506)),
  card('s13', 'ბარბარე ჭანტურია', MARKETING, code(45, 12795)),
  card('s14', 'სანდრო ღლონტი', ANALYTICS, code(119, 65012)),
  card('s15', 'მაია ჩხეიძე', PROJECTS, code(68, 2468)),
  card('s16', 'ოთარ ჰაჯიშვილი', NETWORKS, code(180, 13579)),
  // A programme that is not on the list.
  card('twoline', 'ალექსანდრა\nმაღრაძე-ბერიძე', ['ლოჯისტიკა'], code(21, 4321)),
];

export const cardById = (id: string): StudentCard => CARDS.find((c) => c.id === id) ?? CARDS[0]!;

export async function loadFonts(): Promise<void> {
  await Promise.all([500, 700].map((w) => document.fonts.load(`${w} 40px 'Noto Sans Georgian Variable'`, 'აბგ')));
}

function canvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const element = document.createElement('canvas');
  element.width = width;
  element.height = height;
  return [element, element.getContext('2d')!];
}

const PAPER = '#ececea';
const HEADER = '#b31a20';
const INK = '#161416';
const RED = '#a9141f';
const GREY = '#4c484a';

function type(context: CanvasRenderingContext2D, size: number, weight: number, colour: string): void {
  context.font = `${weight} ${size}px ${FONT}`;
  context.fillStyle = colour;
  context.textAlign = 'left';
  context.textBaseline = 'middle';
}

/** A name too wide for one line is printed on two, as the card printer does. */
function nameLines(context: CanvasRenderingContext2D, name: string): string[] {
  if (name.includes('\n')) return name.split('\n');
  return context.measureText(name).width <= 530 || !name.includes(' ') ? [name] : name.split(' ');
}

/** Portrait front, 630 x 1000 units. */
export function drawFront(student: StudentCard): HTMLCanvasElement {
  const [element, context] = canvas(1260, 2000);
  context.scale(2, 2);
  context.fillStyle = PAPER;
  context.fillRect(0, 0, 630, 1000);

  context.fillStyle = HEADER;
  context.fillRect(0, 0, 630, 332);
  context.fillStyle = '#d0728f';
  for (let row = 0; row < 4; row++) {
    for (let column = 0; column < 8; column++) {
      if (row === 0 && column === 0) continue;
      context.fillRect(56 + column * 71.5, 43 + row * 70, 30, 30);
    }
  }

  const left = 52;
  type(context, 45, 700, INK);
  const names = nameLines(context, student.name);
  names.forEach((text, i) => context.fillText(text, left, (names.length > 1 ? 400 : 405) + i * 47, 560));
  // A second name line pushes everything below it down.
  const push = (names.length - 1) * 55;

  context.fillStyle = RED;
  context.fillRect(left, 450 + push, 204, 6);
  type(context, 36, 700, RED);
  student.program.forEach((text, i) => context.fillText(text, left, 496 + push + i * 44, 560));
  const below = push + (student.program.length - 1) * 44;
  type(context, 27, 500, GREY);
  context.fillText('გაცემის თარიღი: 01.10.2025', left, 556 + below);
  context.fillText('დასრულების თარიღი: 01.10.2029', left, 595 + below);

  context.fillStyle = HEADER;
  context.fillRect(left, 906, 24, 24);
  context.fillRect(left + 26, 932, 24, 24);
  type(context, 34, 700, INK);
  context.fillText('SKILLWILL', 118, 918);
  context.fillText('COLLEGE', 118, 950);
  context.fillStyle = HEADER;
  context.fillRect(378, 900, 252, 62);
  type(context, 30, 700, '#f6e9ea');
  context.fillText('სტუდენტი', 420, 932);
  return element;
}

/** Variations in the printed digits, so reading is not tuned to one drawing. */
export interface PrintStyle {
  dot?: number;
  /** Where the first number starts, in card units from the left (normally 346). */
  startAt?: number;
  /** A fainter, smaller comma. */
  smallComma?: boolean;
}

/** Landscape back, 1000 x 630 units: fixed-pitch dot numbers along the lower right. */
export function drawBack(student: StudentCard, style: PrintStyle = {}): HTMLCanvasElement {
  const [element, context] = canvas(2000, 1260);
  context.scale(2, 2);
  context.fillStyle = PAPER;
  context.fillRect(0, 0, 1000, 630);

  const pitch = 31.2;
  const across = 5.3;
  const down = 5.6;
  let x = style.startAt ?? 346;
  context.fillStyle = '#141214';
  for (const character of `${student.left} ${student.right}`) {
    const glyph = DOT_FONT[character];
    glyph?.forEach((row, r) => {
      [...row].forEach((on, c) => {
        if (on !== '1') return;
        context.beginPath();
        const radius = across * (style.dot ?? 0.55) * (character === ',' && style.smallComma ? 0.75 : 1);
        context.arc(x + 5 + c * across, 555 + r * down, radius, 0, Math.PI * 2);
        context.fill();
      });
    });
    x += pitch;
  }
  return element;
}

/** The camera's view: a pale desk, barely different from the card, as at the real station. */
export function renderScene(
  width: number, height: number, student: StudentCard | null, side: 'front' | 'back', options: SceneOptions = {},
): HTMLCanvasElement {
  const mounted = options.mounted ?? 0;
  const sideways = mounted === 90 || mounted === 270;
  const [upright, context] = canvas(sideways ? height : width, sideways ? width : height);
  const W = upright.width;
  const H = upright.height;
  context.fillStyle = options.desk ?? '#dededc';
  context.fillRect(0, 0, W, H);

  if (student) {
    const art = side === 'front' ? drawFront(student) : drawBack(student, options.print);
    const long = Math.min(H * 0.85, W * 0.85) * (options.scale ?? 1);
    const short = long / 1.586;
    const [w, h] = side === 'front' ? [short, long] : [long, short];
    context.save();
    context.translate(W / 2 + (options.dx ?? 0) * W, H / 2 + (options.dy ?? 0) * H);
    context.rotate(((options.tilt ?? 0) * Math.PI) / 180);
    context.imageSmoothingQuality = 'high';
    if (options.blur) context.filter = `blur(${options.blur * (H / 1080)}px)`;
    // Real cards have rounded corners, so the desk shows there.
    context.save();
    context.beginPath();
    context.roundRect(-w / 2, -h / 2, w, h, long * 0.037);
    context.clip();
    context.drawImage(art, -w / 2, -h / 2, w, h);
    context.restore();
    context.strokeStyle = 'rgba(0,0,0,0.16)';
    context.lineWidth = 2;
    context.beginPath();
    context.roundRect(-w / 2, -h / 2, w, h, long * 0.037);
    context.stroke();
    context.filter = 'none';
    if (options.glare) {
      const gy = side === 'front' ? -h / 2 + h * 0.43 : -h / 2 + h * 0.93;
      const gx = side === 'front' ? 0 : w * 0.1;
      const radius = side === 'front' ? w * 0.42 : w * 0.2;
      const gradient = context.createRadialGradient(gx, gy, 0, gx, gy, radius);
      gradient.addColorStop(0, 'rgba(255,255,255,1)');
      gradient.addColorStop(0.65, 'rgba(255,255,255,0.97)');
      gradient.addColorStop(1, 'rgba(255,255,255,0)');
      context.fillStyle = gradient;
      context.fillRect(gx - radius, gy - radius, radius * 2, radius * 2);
    }
    context.restore();
  }

  if (options.light !== undefined && options.light < 1) {
    const level = Math.round(255 * options.light);
    context.globalCompositeOperation = 'multiply';
    context.fillStyle = `rgb(${level},${level},${level})`;
    context.fillRect(0, 0, W, H);
    context.globalCompositeOperation = 'source-over';
  }
  if (!mounted) return upright;
  const [frame, turned] = canvas(width, height);
  turned.translate(width / 2, height / 2);
  // The app turns the frame clockwise by `mounted` to make it upright again.
  turned.rotate((-mounted * Math.PI) / 180);
  turned.drawImage(upright, -W / 2, -H / 2);
  return frame;
}
