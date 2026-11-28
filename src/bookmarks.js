// Browser bookmarks and the isolated browser-preview adapter.
(function (root) {
const DemoTree = [
  {
    id: '0', title: '', children: [
      { id: '1', title: '书签栏', children: [
        { id: '11', title: 'GitHub', url: 'https://github.com/' },
        { id: '12', title: 'MDN Web Docs', url: 'https://developer.mozilla.org/' },
        { id: '13', title: 'Vite 官方文档', url: 'https://cn.vitejs.dev/' },
        { id: '14', title: 'Vue.js 官方文档', url: 'https://cn.vuejs.org/' },
        { id: '15', title: 'React 官方文档', url: 'https://react.dev/' }
      ] },
      { id: '2', title: '其他书签', children: [
        { id: '21', title: '开发', children: [
          { id: '211', title: '前端', children: [
            { id: '2111', title: 'TypeScript 中文文档', url: 'https://www.typescriptlang.org/' },
            { id: '2112', title: 'ESLint - Pluggable JavaScript Linter', url: 'https://eslint.org/' },
            { id: '2113', title: 'Prettier 中文文档', url: 'https://prettier.io/' },
            { id: '2114', title: 'Axios', url: 'https://axios-http.com/' }
          ] },
          { id: '212', title: '后端', children: [
            { id: '2121', title: 'Node.js', url: 'https://nodejs.org/' },
            { id: '2122', title: 'PostgreSQL', url: 'https://www.postgresql.org/' }
          ] },
          { id: '213', title: '运维', children: [
            { id: '2131', title: 'Docker Docs', url: 'https://docs.docker.com/' },
            { id: '2132', title: 'Linux 命令行', url: 'https://linuxcommand.org/' }
          ] },
          { id: '214', title: '工具链', children: [
            { id: '2141', title: 'Postman API Platform', url: 'https://www.postman.com/' },
            { id: '2142', title: 'Stack Overflow', url: 'https://stackoverflow.com/' },
            { id: '2143', title: 'Git', url: 'https://git-scm.com/' }
          ] }
        ] },
        { id: '22', title: '设计', children: [
          { id: '221', title: 'Figma', url: 'https://www.figma.com/' },
          { id: '222', title: 'Dribbble', url: 'https://dribbble.com/' }
        ] },
        { id: '23', title: '论文', children: [
          { id: '231', title: 'arXiv', url: 'https://arxiv.org/' },
          { id: '232', title: 'Papers with Code', url: 'https://paperswithcode.com/' }
        ] },
        { id: '24', title: '视频', children: [
          { id: '241', title: 'Bilibili', url: 'https://www.bilibili.com/' },
          { id: '242', title: 'YouTube', url: 'https://www.youtube.com/' }
        ] },
        { id: '25', title: '稍后阅读', children: [
          { id: '251', title: '掘金', url: 'https://juejin.cn/' },
          { id: '252', title: 'GitHub duplicate demo', url: 'https://github.com/?utm_source=demo' }
        ] }
      ] }
    ]
  }
];

class BookmarkAdapter {
  constructor() {
    this.demoTree = structuredClone(DemoTree);
    this.demoNextId = 9000;
  }
  get isChrome() { return Boolean(globalThis.chrome?.bookmarks); }
  _call(method, ...args) {
    return new Promise((resolve, reject) => {
      try {
        chrome.bookmarks[method](...args, (result) => {
          const err = chrome.runtime?.lastError;
          if (err) reject(new Error(err.message));
          else resolve(result);
        });
      } catch (err) { reject(err); }
    });
  }
  async getTree() {
    if (this.isChrome) return this._call('getTree');
    return structuredClone(this.demoTree);
  }
  async move(id, destination) {
    if (this.isChrome) return this._call('move', String(id), destination);
    const parent = this._findNode(destination.parentId, this.demoTree);
    if (!parent || parent.url) throw new Error('目标文件夹不存在');
    const node = this._findAndDetach(id, this.demoTree);
    if (!node) throw new Error('书签不存在');
    parent.children ||= [];
    parent.children.splice(destination.index ?? parent.children.length, 0, node);
    node.parentId = parent.id;
    return node;
  }
  async update(id, changes) {
    if (this.isChrome) return this._call('update', String(id), changes);
    const node = this._findNode(id, this.demoTree);
    if (!node) throw new Error('书签不存在');
    Object.assign(node, changes);
    return node;
  }
  async remove(id) {
    if (this.isChrome) return this._call('remove', String(id));
    const node = this._findNode(id, this.demoTree);
    if (!node || node.children?.length) throw new Error('书签不存在或文件夹非空');
    return this._findAndDetach(id, this.demoTree);
  }
  async create(data) {
    if (this.isChrome) return this._call('create', data);
    const parent = this._findNode(data.parentId, this.demoTree);
    if (!parent || parent.url) throw new Error('目标文件夹不存在');
    const node = { id: String(this.demoNextId++), title: data.title || '新建书签' };
    if (data.url) node.url = data.url;
    parent.children ||= [];
    parent.children.splice(data.index ?? parent.children.length, 0, node);
    return node;
  }
  onChanged(callback) {
    if (!this.isChrome) return;
    chrome.bookmarks.onCreated.addListener(callback);
    chrome.bookmarks.onRemoved.addListener(callback);
    chrome.bookmarks.onChanged.addListener(callback);
    chrome.bookmarks.onMoved.addListener(callback);
    chrome.bookmarks.onChildrenReordered.addListener(callback);
  }
  _findNode(id, nodes) {
    for (const node of nodes) {
      if (String(node.id) === String(id)) return node;
      const found = node.children ? this._findNode(id, node.children) : null;
      if (found) return found;
    }
    return null;
  }
  _findAndDetach(id, nodes) {
    for (const node of nodes) {
      if (!node.children) continue;
      const idx = node.children.findIndex((child) => String(child.id) === String(id));
      if (idx >= 0) return node.children.splice(idx, 1)[0];
      const found = this._findAndDetach(id, node.children);
      if (found) return found;
    }
    return null;
  }
}

root.BookmarkWallBookmarks = { BookmarkAdapter };
})(globalThis);
