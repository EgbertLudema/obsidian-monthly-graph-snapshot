const { Plugin, PluginSettingTab, Setting, Notice, normalizePath, moment } = require('obsidian');

const DEFAULTS = { folder: 'Graph snapshots', settleSeconds: 10, writeNote: true, crop: true, installedMonth: null };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = class MonthlyGraphSnapshot extends Plugin {
  async onload() {
    this.settings = Object.assign({}, DEFAULTS, await this.loadData());
    if (!this.settings.installedMonth) {
      this.settings.installedMonth = moment().format('YYYY-MM');
      await this.saveData(this.settings);
    }
    this.busy = false;
    this.addSettingTab(new SnapshotSettingTab(this.app, this));
    this.addCommand({
      id: 'take-now',
      name: 'Take snapshot now (current month)',
      callback: () => this.takeSnapshot(moment().format('YYYY-MM')),
    });
    this.app.workspace.onLayoutReady(() => {
      // First check one minute after startup (vault index ready), then hourly.
      window.setTimeout(() => this.check(), 60 * 1000);
      this.registerInterval(window.setInterval(() => this.check(), 60 * 60 * 1000));
    });
  }

  path(key, ext) {
    return normalizePath(`${this.settings.folder}/${key}.${ext}`);
  }

  async check() {
    if (this.busy) return;
    const now = moment();
    const cur = now.format('YYYY-MM');
    const prev = now.clone().subtract(1, 'month').format('YYYY-MM');
    const adapter = this.app.vault.adapter;
    // Catch up: last month was missed (Obsidian was closed on its last day).
    if (prev >= this.settings.installedMonth && !(await adapter.exists(this.path(prev, 'png')))) {
      return this.takeSnapshot(prev);
    }
    // Regular: last day of the month.
    if (now.date() === now.daysInMonth() && !(await adapter.exists(this.path(cur, 'png')))) {
      return this.takeSnapshot(cur);
    }
  }

  async takeSnapshot(key) {
    if (this.busy) return;
    this.busy = true;
    let leaf;
    try {
      leaf = this.app.workspace.getLeaf('tab');
      await leaf.setViewState({ type: 'graph', active: true });
      await this.app.workspace.revealLeaf(leaf);
      await sleep(this.settings.settleSeconds * 1000);
      let png = await this.capture(leaf.view);
      if (this.settings.crop) png = await cropToContent(png, 40);

      const adapter = this.app.vault.adapter;
      const folder = normalizePath(this.settings.folder);
      if (!(await adapter.exists(folder))) await this.app.vault.createFolder(folder);
      await adapter.writeBinary(this.path(key, 'png'), png);

      if (this.settings.writeNote) {
        const notes = this.app.vault.getMarkdownFiles().length;
        let links = 0;
        const rl = this.app.metadataCache.resolvedLinks;
        for (const s in rl) for (const t in rl[s]) links += rl[s][t];
        const md = [
          '---',
          `month: ${key}`,
          `created: ${moment().format('YYYY-MM-DD HH:mm')}`,
          `caught_up: ${key !== moment().format('YYYY-MM')}`,
          `notes: ${notes}`,
          `links: ${links}`,
          '---',
          '',
          `![[${key}.png]]`,
          '',
        ].join('\n');
        await adapter.write(this.path(key, 'md'), md);
      }
      new Notice(`Graph snapshot saved: ${this.path(key, 'png')}`);
    } catch (e) {
      console.error('Monthly Graph Snapshot failed', e);
      new Notice('Graph snapshot failed: ' + (e && e.message ? e.message : e), 10000);
    } finally {
      if (leaf) leaf.detach();
      this.busy = false;
    }
  }

  async capture(view) {
    const canvas = view.containerEl.querySelector('canvas');
    if (!canvas) throw new Error('graph canvas not found');

    // Method 1: re-render the graph and read the canvas immediately.
    try {
      const px = view.renderer && view.renderer.px;
      if (px && px.renderer && px.stage) px.renderer.render(px.stage);
      const out = document.createElement('canvas');
      out.width = canvas.width;
      out.height = canvas.height;
      const ctx = out.getContext('2d');
      ctx.fillStyle = backgroundOf(view.containerEl);
      ctx.fillRect(0, 0, out.width, out.height);
      ctx.drawImage(canvas, 0, 0);
      if (!isBlank(ctx, out.width, out.height)) return await canvasToPng(out);
    } catch (e) {
      console.warn('Monthly Graph Snapshot: canvas capture failed, falling back', e);
    }

    // Method 2: screenshot of the graph area via Electron, with the graph controls hidden.
    let remote;
    try { remote = require('electron').remote; } catch (e) {}
    if (!remote) { try { remote = require('@electron/remote'); } catch (e) {} }
    if (!remote) throw new Error('could not capture the graph');
    const hidden = Array.from(view.containerEl.querySelectorAll('.graph-controls, .graph-controls-button, .view-header'));
    const prev = hidden.map((el) => el.style.visibility);
    hidden.forEach((el) => (el.style.visibility = 'hidden'));
    try {
      await sleep(100);
      const r = canvas.getBoundingClientRect();
      const img = await remote.getCurrentWebContents().capturePage({
        x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height),
      });
      const buf = img.toPNG();
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    } finally {
      hidden.forEach((el, i) => (el.style.visibility = prev[i]));
    }
  }
};

function backgroundOf(el) {
  return getComputedStyle(el).getPropertyValue('--background-primary').trim() || '#1e1e1e';
}

function isBlank(ctx, w, h) {
  const d = ctx.getImageData(0, 0, w, h).data;
  const [r0, g0, b0] = [d[0], d[1], d[2]];
  let diff = 0;
  for (let i = 0; i < d.length; i += 16) {
    if (Math.abs(d[i] - r0) + Math.abs(d[i + 1] - g0) + Math.abs(d[i + 2] - b0) > 30) diff++;
  }
  return diff < (w * h) / 4 / 1000; // fewer than 0.1% differing pixels = empty
}

async function canvasToPng(canvas) {
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
  return await blob.arrayBuffer();
}

// Trim the empty background around the graph, keeping some padding.
async function cropToContent(png, pad) {
  const url = URL.createObjectURL(new Blob([png], { type: 'image/png' }));
  try {
    const img = await new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = rej;
      i.src = url;
    });
    const w = img.naturalWidth, h = img.naturalHeight;
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, w, h).data;
    const [r0, g0, b0] = [d[0], d[1], d[2]];
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        if (Math.abs(d[i] - r0) + Math.abs(d[i + 1] - g0) + Math.abs(d[i + 2] - b0) > 30) {
          if (x < x0) x0 = x; if (x > x1) x1 = x;
          if (y < y0) y0 = y; if (y > y1) y1 = y;
        }
      }
    }
    if (x1 < 0) return png;
    x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad);
    x1 = Math.min(w - 1, x1 + pad); y1 = Math.min(h - 1, y1 + pad);
    const out = document.createElement('canvas');
    out.width = x1 - x0 + 1; out.height = y1 - y0 + 1;
    out.getContext('2d').drawImage(c, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
    return await canvasToPng(out);
  } finally {
    URL.revokeObjectURL(url);
  }
}

class SnapshotSettingTab extends PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }
  display() {
    const { containerEl } = this;
    const save = () => this.plugin.saveData(this.plugin.settings);
    containerEl.empty();
    new Setting(containerEl)
      .setName('Snapshot folder')
      .setDesc('Folder in your vault where all snapshots are stored.')
      .addText((t) => t.setValue(this.plugin.settings.folder).onChange(async (v) => {
        this.plugin.settings.folder = v.trim() || DEFAULTS.folder;
        await save();
      }));
    new Setting(containerEl)
      .setName('Settle time (seconds)')
      .setDesc('How long the graph may settle before the snapshot is taken.')
      .addText((t) => t.setValue(String(this.plugin.settings.settleSeconds)).onChange(async (v) => {
        const n = parseInt(v, 10);
        if (n > 0) { this.plugin.settings.settleSeconds = n; await save(); }
      }));
    new Setting(containerEl)
      .setName('Crop to graph')
      .setDesc('Trim the empty space around the graph.')
      .addToggle((t) => t.setValue(this.plugin.settings.crop).onChange(async (v) => {
        this.plugin.settings.crop = v;
        await save();
      }));
    new Setting(containerEl)
      .setName('Note per snapshot')
      .setDesc('Create a note next to each PNG with the number of notes and links.')
      .addToggle((t) => t.setValue(this.plugin.settings.writeNote).onChange(async (v) => {
        this.plugin.settings.writeNote = v;
        await save();
      }));
  }
}
