const { Plugin, TFile, TFolder, MarkdownRenderChild, MarkdownView, Notice } = require("obsidian");
// Dossier à la racine du coffre, sans le numéro placé devant son nom (« 2 Domaines », « 02 Domaines »).
const BASE = "Domaines";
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
  planifier(f, delai) {
    clearTimeout(this.minuteurs.get(f.path));
    this.minuteurs.set(f.path, setTimeout(() => { this.minuteurs.delete(f.path); this.traiter(f).catch((e) => console.error("[proprietes-domaines]", e)); }, delai));
  }
  onload() {
    this.minuteurs = new Map();
    this.registerEvent(this.app.metadataCache.on("changed", (f) => this.planifier(f, 1500)));
    // Propriétés gardées dans « Métadonnées des fichiers.json » (module « Index du coffre » 0.17.0 ou plus).
    this.registerEvent(this.app.workspace.on("index-coffre:proprietes", (chemins, info) => {
      const ouverte = this.app.workspace.getActiveFile();
      if (ouverte && !info?.initial && (chemins ?? []).includes(ouverte.path)) this.planifier(ouverte, 1500);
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
  // Accès aux propriétés du module « Index du coffre », ou null s'il est absent.
  magasin() { return this.app.plugins.plugins["index-coffre"]?.api ?? null; }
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
    const magasin = this.magasin();
    const dansJson = !!magasin?.dansJson(file.path);
    if (magasin?.occupe) return;
    // La saisie peut venir du panneau « Propriétés et rétroliens » : la note ouverte n'a alors pas le curseur.
    const vue = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (!(file instanceof TFile) || file.extension !== "md") return;
    if (dansJson ? this.app.workspace.getActiveFile()?.path !== file.path : vue?.file?.path !== file.path) return;
    if (/(^|\/)Modèles\//.test(file.path) || (!dansJson && vue.getState()?.source === true)) return;
    const fm = magasin ? magasin.lire(file) : this.app.metadataCache.getFileCache(file)?.frontmatter;
    if (!fm) return;
    const liens = new Map();
    for (const [prop, sous] of Object.entries(DOSSIERS)) {
      for (const v of [].concat(fm[prop] ?? [])) {
        const n = nomSaisi(v);
        if (n) { const l = await this.lien(sous, n); if (l) liens.set(prop + "\0" + v, l); }
      }
    }
    if (!liens.size) return;
    // Le panneau Propriétés ne se met pas à jour tant qu'un de ses champs a le curseur,
    // et il réécrit ensuite l'ancienne valeur. On attend que le champ soit vide, puis on le quitte.
    const actif = document.activeElement;
    if (actif && actif !== document.body && actif.closest?.(".metadata-container")) {
      const texte = "value" in actif ? actif.value : actif.textContent;
      if ((texte ?? "").trim()) { this.planifier(file, 1000); return; }
      actif.blur();
      await new Promise((r) => setTimeout(r, 400));
    }
    const relier = (f) => {
      for (const prop of Object.keys(DOSSIERS)) {
        const r = (v) => liens.get(prop + "\0" + v) ?? v;
        if (Array.isArray(f[prop])) f[prop] = f[prop].map(r); else if (f[prop] != null) f[prop] = r(f[prop]);
      }
    };
    await (magasin ? magasin.modifier(file, relier) : this.app.fileManager.processFrontMatter(file, relier));
  }
  async lien(sous, nom) {
    const base = this.app.vault.getRoot().children.find((c) => c instanceof TFolder && c.name.replace(/^\d+\s+/, "") === BASE);
    const d = base && this.app.vault.getAbstractFileByPath(`${base.path}/${sous}`);
    if (!(d instanceof TFolder)) return null; // on ne crée jamais de dossier
    const cle = (s) => s.normalize("NFC").toLowerCase();
    let f = d.children.find((c) => c instanceof TFile && c.extension === "md" && cle(c.basename) === cle(nom));
    if (!f) {
      const chemin = `${d.path}/${nom}.md`, magasin = this.magasin();
      f = await (magasin ? magasin.creer(chemin, { type: sous.toLowerCase() }) : this.app.vault.create(chemin, `---\ntype: ${sous.toLowerCase()}\n---\n`));
      new Notice(`Page créée : ${sous} / ${nom}`);
    }
    return `[[${f.path.replace(/\.md$/, "")}|${f.basename}]]`;
  }
}
module.exports = ProprietesDomaines;
module.exports.nomSaisi = nomSaisi;
