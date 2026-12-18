/**
 * Replaces the browser's camera API with simulated inputs, for development and tests.
 * Loaded only with `?sim` in a development or test build.
 */
import { CARDS, cardById, loadFonts, renderScene, type SceneOptions } from './fixtures';

interface Device { id: string; label: string; width: number; height: number }

const DEVICES: Device[] = [
  { id: 'sim-pro', label: 'Sim Pro Camera (4K)', width: 3840, height: 2160 },
  { id: 'sim-web', label: 'Sim Webcam (720p)', width: 1280, height: 720 },
  { id: 'sim-virtual', label: 'Sim Virtual Camera', width: 1920, height: 1080 },
];

interface Feed { device: Device; canvas: HTMLCanvasElement; track: MediaStreamTrack; scene: HTMLCanvasElement | null }

export async function installSim(): Promise<void> {
  await loadFonts();
  const plugged = new Set(DEVICES.map((d) => d.id));
  const busy = new Set<string>();
  const feeds = new Set<Feed>();
  const requests: MediaStreamConstraints[] = [];
  const applied: unknown[] = [];
  let denied = false;
  let delay = 30;
  let frozen = false;
  let rejectSize = false;
  let granted = false;
  let current: { card: string; side: 'front' | 'back'; options: SceneOptions } | null = null;

  const media = navigator.mediaDevices;
  const error = (name: string) => new DOMException(name, name);

  const scene = (feed: Feed) =>
    renderScene(feed.canvas.width, feed.canvas.height, current ? cardById(current.card) : null,
      current?.side ?? 'front', current?.options ?? {});

  const paint = (feed: Feed) => {
    feed.scene ??= scene(feed);
    feed.canvas.getContext('2d')!.drawImage(feed.scene, 0, 0);
  };
  setInterval(() => { if (!frozen) feeds.forEach(paint); }, 66);

  const getUserMedia = async (constraints: MediaStreamConstraints): Promise<MediaStream> => {
    requests.push(constraints);
    const video = constraints.video as MediaTrackConstraints;
    const wanted = (video.deviceId as ConstrainDOMStringParameters | undefined)?.exact as string | undefined;
    await new Promise((done) => setTimeout(done, delay));
    if (denied) throw error('NotAllowedError');
    const device = DEVICES.find((d) => d.id === (wanted ?? [...plugged][0]) && plugged.has(d.id));
    if (!device) throw error(wanted ? 'OverconstrainedError' : 'NotFoundError');
    if (busy.has(device.id)) throw error('NotReadableError');
    const askedWidth = (video.width as ConstrainULongRange | undefined)?.ideal;
    if (rejectSize && askedWidth) throw error('OverconstrainedError');
    granted = true;

    const width = Math.min(askedWidth ?? 1920, device.width);
    const height = Math.round((width * 9) / 16);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d')!;
    context.fillRect(0, 0, width, height);
    const stream = canvas.captureStream(15);
    const track = stream.getVideoTracks()[0]!;
    const feed: Feed = { device, canvas, track, scene: null };
    const stop = track.stop.bind(track);
    const settings: Record<string, unknown> = {
      deviceId: device.id, width, height, focusMode: 'continuous', focusDistance: 50, exposureCompensation: 0, zoom: 1,
    };
    Object.defineProperties(track, {
      label: { value: device.label },
      stop: { value: () => { feeds.delete(feed); stop(); } },
      getSettings: { value: () => ({ ...settings }) },
      getCapabilities: {
        value: () => ({
          width: { min: 320, max: device.width },
          height: { min: 240, max: device.height },
          ...(device.id === 'sim-pro'
            ? {
                focusMode: ['continuous', 'manual'],
                focusDistance: { min: 0, max: 100, step: 1 },
                exposureCompensation: { min: -2, max: 2, step: 0.5 },
                zoom: { min: 1, max: 5, step: 0.1 },
              }
            : {}),
        }),
      },
      applyConstraints: {
        value: async (next: MediaTrackConstraints) => {
          applied.push(next);
          Object.assign(settings, ...(next.advanced ?? []));
        },
      },
    });
    feeds.add(feed);
    paint(feed);
    return stream;
  };

  Object.defineProperties(media, {
    getUserMedia: { configurable: true, value: getUserMedia },
    enumerateDevices: {
      configurable: true,
      value: async () => DEVICES.filter((d) => plugged.has(d.id)).map((d) => ({
        kind: 'videoinput', deviceId: granted ? d.id : '', label: granted ? d.label : '', groupId: '',
      })),
    },
  });

  const refresh = () => feeds.forEach((f) => { f.scene = null; });
  const changed = () => media.dispatchEvent(new Event('devicechange'));

  const api = {
    cards: CARDS,
    requests,
    applied,
    show(card: string, side: 'front' | 'back', options: SceneOptions = {}) {
      current = { card, side, options };
      refresh();
    },
    clear() {
      current = null;
      refresh();
    },
    unplug(id: string) {
      plugged.delete(id);
      for (const feed of [...feeds].filter((f) => f.device.id === id)) {
        feed.track.stop();
        feed.track.dispatchEvent(new Event('ended'));
      }
      changed();
    },
    plug(id: string) {
      plugged.add(id);
      changed();
    },
    setBusy(id: string, value: boolean) {
      if (value) busy.add(id);
      else busy.delete(id);
    },
    deny(value: boolean) { denied = value; },
    setDelay(ms: number) { delay = ms; },
    rejectResolution(value: boolean) { rejectSize = value; },
    freeze(value: boolean) { frozen = value; },
    activeTracks: () => [...feeds].map((f) => f.device.id),
  };
  (window as unknown as { __sim: typeof api }).__sim = api;
  addBar(api);
}

/** A small bar for trying the station by hand without a camera. */
function addBar(api: { show(card: string, side: 'front' | 'back'): void; clear(): void }): void {
  const bar = document.createElement('div');
  bar.className = 'simbar';
  const select = document.createElement('select');
  select.setAttribute('aria-label', 'საცდელი ბარათი');
  select.append(...CARDS.map((c) => new Option(c.name, c.id)));
  const button = (text: string, action: () => void) => {
    const element = document.createElement('button');
    element.type = 'button';
    element.textContent = text;
    element.addEventListener('click', action);
    return element;
  };
  bar.append(
    'სიმულაცია:',
    select,
    button('წინა', () => api.show(select.value, 'front')),
    button('უკანა', () => api.show(select.value, 'back')),
    button('აღება', () => api.clear()),
    button('შემდეგი', () => {
      select.selectedIndex = (select.selectedIndex + 1) % select.options.length;
      api.show(select.value, 'front');
    }),
  );
  document.getElementById('modeBanner')!.after(bar);
}
