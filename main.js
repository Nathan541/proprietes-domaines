const { Plugin, TFile, TFolder, MarkdownRenderChild, MarkdownView, Notice } = require("obsidian");
const BASE = "2 Domaines";
const DOSSIERS = { format: "Format", sujet: "Sujet", "méthode": "Méthode", "aréa": "Aréa", casquette: "Casquette", personne: "Personne", personnes: "Personne" };

// Nom à relier, ou null si la valeur est déjà un chemin, un lien résolu ou un nom interdit.
function nomSaisi(v) {
  if (typeof v !== "string") return null;
  let n = v.trim();
  const m = n.match(/^\[\[([^\]|]+)\]\]$/);
  if (m) n = m[1].trim();
  if (!n || n.startsWith(".") || n.startsWith("{{") || /[\\/:#^\[\]|?*"<>]/.test(n)) return null;
  return n;
}

class ProprietesDomaines extends Plugin {
  onload() {
    this.minuteurs = new Map();
    this.registerEvent(this.app.metadataCache.on("changed", (f) => {
      clearTimeout(this.minuteurs.get(f.path));
      this.minuteurs.set(f.path, setTimeout(() => { this.minuteurs.delete(f.path); this.traiter(f).catch((e) => console.error("[proprietes-domaines]", e)); }, 1500));
    }));
    this.register(() => this.minuteurs.forEach((t) => clearTimeout(t)));
    this.addCommand({ id: "inserer-sommaire", name: "Insérer un sommaire automatique", editorCallback: (ed) => ed.replaceSelection("```sommaire\n```\n") });
    this.registerMarkdownCodeBlockProcessor("sommaire", (_s, el, ctx) => {
      const child = new MarkdownRenderChild(el);
      const rendre = () => this.sommaire(el, ctx.sourcePath);
      child.onload = () => { rendre(); child.registerEvent(this.app.metadataCache.on("changed", (f) => { if (f.path === ctx.sourcePath) rendre(); })); };
      ctx.addChild(child);
    });
  }
  sommaire(el, path) {
    el.empty();
    const f = this.app.vault.getAbstractFileByPath(path);
    const titres = (f && this.app.metadataCache.getFileCache(f)?.headings) || [];
    if (!titres.length) { el.createEl("p", { text: "Aucun titre dans cette note." }); return; }
    const min = Math.min(...titres.map((t) => t.level));
    const ul = el.createEl("ul");
    for (const t of titres) {
      const li = ul.createEl("li");
      li.style.marginInlineStart = `${(t.level - min) * 1.25}em`;
      const a = li.createEl("a", { text: t.heading, cls: "internal-link", href: "#" + t.heading });
      a.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); this.app.workspace.openLinkText("#" + t.heading, path); });
    }
  }
  async traiter(file) {
    // Uniquement la note ouverte, jamais un modèle, jamais pendant la saisie en mode source.
    const vue = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (!(file instanceof TFile) || file.extension !== "md" || vue?.file?.path !== file.path) return;
    if (/(^|\/)Modèles\//.test(file.path) || vue.getState()?.source === true) return;
    const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
    if (!fm) return;
    const liens = new Map();
    for (const [prop, sous] of Object.entries(DOSSIERS)) {
      for (const v of [].concat(fm[prop] ?? [])) {
        const n = nomSaisi(v);
        if (n) { const l = await this.lien(sous, n); if (l) liens.set(prop + "\0" + v, l); }
      }
    }
    if (!liens.size) return;
    await this.app.fileManager.processFrontMatter(file, (f) => {
      for (const prop of Object.keys(DOSSIERS)) {
        const r = (v) => liens.get(prop + "\0" + v) ?? v;
        if (Array.isArray(f[prop])) f[prop] = f[prop].map(r); else if (f[prop] != null) f[prop] = r(f[prop]);
      }
    });
  }
  async lien(sous, nom) {
    const d = this.app.vault.getAbstractFileByPath(`${BASE}/${sous}`);
    if (!(d instanceof TFolder)) return null; // on ne crée jamais de dossier
    const cle = (s) => s.normalize("NFC").toLowerCase();
    let f = d.children.find((c) => c instanceof TFile && c.extension === "md" && cle(c.basename) === cle(nom));
    if (!f) {
      f = await this.app.vault.create(`${BASE}/${sous}/${nom}.md`, `---\ntype: ${sous.toLowerCase()}\n---\n`);
      new Notice(`Page créée : ${sous} / ${nom}`);
    }
    return `[[${f.path.replace(/\.md$/, "")}|${f.basename}]]`;
  }
}
module.exports = ProprietesDomaines;
module.exports.nomSaisi = nomSaisi;
