/** Draws the camera picture, the card guide and the crop windows, using one mapping. */
import { clampRect, normToView, viewRect, type Rect, type Rotation, type Side, type Size } from '../vision/geometry';
import type { Windows } from '../vision/layout';
import { T } from './strings';

export interface PreviewState {
  native: Size;
  rotation: Rotation;
  zoom: number;
  side: Side | null;
  guide: Rect | null;
  windows: Windows;
  calibrating: boolean;
}

type WindowName = keyof Windows;
const SIDE_WINDOWS: Record<Side, WindowName[]> = { front: ['name', 'program'], back: ['code'] };

export interface PreviewEvents {
  guide(side: Side, rect: Rect): void;
  window(name: WindowName, rect: Rect): void;
}

export class Preview {
  private state: PreviewState | null = null;
  private frame: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private built = '';
  private readonly stage: HTMLElement;
  private readonly video: HTMLVideoElement;
  private readonly guide: HTMLElement;
  private readonly events: PreviewEvents;

  constructor(stage: HTMLElement, video: HTMLVideoElement, guide: HTMLElement, events: PreviewEvents) {
    this.stage = stage;
    this.video = video;
    this.guide = guide;
    this.events = events;
    new ResizeObserver(() => this.state && this.draw(this.state)).observe(stage);
  }

  draw(state: PreviewState): void {
    this.state = state;
    const { native, rotation, zoom, side, guide } = state;
    this.frame = viewRect(native, { w: this.stage.clientWidth, h: this.stage.clientHeight }, rotation, zoom);
    const turned = rotation === 90 || rotation === 270;
    const width = turned ? this.frame.h : this.frame.w;
    const height = turned ? this.frame.w : this.frame.h;
    Object.assign(this.video.style, {
      width: `${width}px`,
      height: `${height}px`,
      left: `${this.frame.x + (this.frame.w - width) / 2}px`,
      top: `${this.frame.y + (this.frame.h - height) / 2}px`,
      transform: `rotate(${rotation}deg)`,
    });

    if (!side || !guide || !this.frame.w) {
      this.guide.hidden = true;
      return;
    }
    this.guide.hidden = false;
    this.place(this.guide, normToView(guide, this.frame));
    this.guide.dataset.side = side;

    const key = `${side}:${state.calibrating}`;
    if (key !== this.built) {
      this.built = key;
      this.build(side, state.calibrating);
    }
    for (const element of this.guide.querySelectorAll<HTMLElement>('.window')) {
      const rect = state.windows[element.dataset.name as WindowName];
      Object.assign(element.style, {
        left: `${rect.x * 100}%`, top: `${rect.y * 100}%`, width: `${rect.w * 100}%`, height: `${rect.h * 100}%`,
      });
    }
  }

  private place(element: HTMLElement, rect: Rect): void {
    Object.assign(element.style, { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.w}px`, height: `${rect.h}px` });
  }

  private build(side: Side, calibrating: boolean): void {
    this.guide.replaceChildren();
    this.guide.classList.toggle('calibrating', calibrating);
    this.guide.onpointerdown = null;
    this.guide.onkeydown = null;
    this.guide.removeAttribute('tabindex');
    if (!calibrating) {
      if (side === 'back') {
        const hint = document.createElement('div');
        hint.className = 'hint';
        this.guide.append(hint);
      }
      return;
    }
    this.editable(this.guide, () => this.state!.guide!, () => this.frame, (rect) => this.events.guide(side, rect));
    this.addHandle(this.guide, () => this.state!.guide!, () => this.frame, (rect) => this.events.guide(side, rect));
    for (const name of SIDE_WINDOWS[side]) {
      const element = document.createElement('div');
      element.className = 'window';
      element.dataset.name = name;
      const label = document.createElement('span');
      label.textContent = T.guideNames[name];
      element.append(label);
      const get = () => this.state!.windows[name];
      const base = () => normToView(this.state!.guide!, this.frame);
      this.editable(element, get, base, (rect) => this.events.window(name, rect));
      this.addHandle(element, get, base, (rect) => this.events.window(name, rect));
      this.guide.append(element);
    }
  }

  /** Drag to move; arrow keys move, Shift + arrows resize. */
  private editable(element: HTMLElement, get: () => Rect, base: () => Rect, set: (rect: Rect) => void): void {
    element.tabIndex = 0;
    element.onpointerdown = (event) => this.drag(event, element, get(), base(), set, false);
    element.onkeydown = (event) => {
      const step = 0.005;
      const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
      if (!delta) return;
      event.preventDefault();
      event.stopPropagation();
      const rect = get();
      const [dx, dy] = delta as [number, number];
      set(clampRect(event.shiftKey ? { ...rect, w: rect.w + dx, h: rect.h + dy } : { ...rect, x: rect.x + dx, y: rect.y + dy }, 0.02));
    };
  }

  private addHandle(parent: HTMLElement, get: () => Rect, base: () => Rect, set: (rect: Rect) => void): void {
    const handle = document.createElement('div');
    handle.className = 'handle';
    handle.onpointerdown = (event) => this.drag(event, handle, get(), base(), set, true);
    parent.append(handle);
  }

  private drag(
    event: PointerEvent, element: HTMLElement, start: Rect, base: Rect, set: (rect: Rect) => void, resize: boolean,
  ): void {
    event.preventDefault();
    event.stopPropagation();
    element.setPointerCapture(event.pointerId);
    const move = (e: PointerEvent) => {
      const dx = (e.clientX - event.clientX) / base.w;
      const dy = (e.clientY - event.clientY) / base.h;
      set(clampRect(resize ? { ...start, w: start.w + dx, h: start.h + dy } : { ...start, x: start.x + dx, y: start.y + dy }, 0.02));
    };
    const end = () => {
      element.removeEventListener('pointermove', move);
      element.removeEventListener('pointerup', end);
      element.removeEventListener('pointercancel', end);
    };
    element.addEventListener('pointermove', move);
    element.addEventListener('pointerup', end);
    element.addEventListener('pointercancel', end);
  }
}
