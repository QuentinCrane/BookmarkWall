const fs = require('fs');
const files = ['src/bookmarks.js', 'src/poster-store.js', 'src/settings.js', 'src/app.js'];
function appSource({ features = true } = {}) {
  let source = files.map((file) => fs.readFileSync(file, 'utf8')).join('\n');
  if (features) {
    for (const feature of ['posters', 'ai']) {
      const name = `install_${feature}`;
      source += '\n' + fs.readFileSync(`src/features/${feature}.js`, 'utf8')
        .replace('export function install(', `function ${name}(`);
      source += `\n${name}(App, App.featureContext()); App.loadedFeatures.add('${feature}');`;
    }
    source += '\nObject.assign(globalThis, App.posterHelpers);';
  }
  return source;
}
module.exports = { appSource };
