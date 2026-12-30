import fs from 'node:fs'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'
import {Resvg} from '@resvg/resvg-js'
import {zipSync} from 'fflate'
import {normalize,uniqueNames} from '../extension/model.mjs'

process.chdir(fileURLToPath(new URL('../',import.meta.url)))
const read=name=>fs.readFileSync(name,'utf8')
const write=(file,data)=>fs.writeFileSync(file,data)
const parse=file=>JSON.parse(read(file))
const dest='dist/extension/'
fs.mkdirSync(dest,{recursive:true})
const release=parse('package.json')
const manifest=parse('extension/manifest.json')
if(manifest.version!==release.version)throw Error('Manifest version mismatch')
const shapes=`arrow-left arrow-right chevron-left chevron-right chevron-down chevron-up
  arrow-up arrow-down arrow-up-down arrow-down-to-line arrow-up-right arrow-left-right
  panel-left panel-left-close panel-left-open panel-top book-open file-plus-2 file-text image images
  panels-top-left files file-archive folder folder-open folder-plus folder-input folder-down folder-search
  settings-2 settings sliders-horizontal ellipsis ellipsis-vertical history clock-3 circle-check
  check circle-dot circle-alert triangle-alert cloud-off link link-2 unplug wifi-off
  hard-drive monitor sun moon languages check-check search x plus minus refresh-cw
  trash-2 rotate-ccw rotate-ccw-key copy clipboard clipboard-check pencil square-pen
  replace grip-vertical list-ordered list layout-grid archive box split git-commit-horizontal
  git-compare git-branch diff text-cursor-input type heading-2 gallery-horizontal-end
  columns-2 maximize-2 maximize minimize-2 maximize-2 scan expand shrink zoom-in zoom-out
  download upload play pause square octagon-pause alert-circle circle-help info
  import save timer laptop external-link eye eye-off menu panels-top-left package-open
  circle-dashed loader-circle tool-case globe lock-keyhole key-round folder-archive file-input
  folder-output mouse-pointer-2 archive-restore file-check-2 activity notebook-text`
  .split(/\s+/).filter(name=>name && !['rotate-ccw-key','tool-case','alert-circle'].includes(name))
const svg=name=>read('node_modules/lucide-static/icons/'+name+'.svg')
const icons=names=>Object.fromEntries(names.map(name=>[name,svg(name)]))
const sample=parse('examples/project.hse.json')
const pictures=Object.fromEntries(uniqueNames(normalize(sample)).map(n=>[n,'data:image/png;base64,'+fs.readFileSync('examples/'+n).toString('base64')]))
const embed=(names)=>({
  name:'local-assets',
  setup(build){
    build.onResolve({filter:/^pereplet:/},args=>({path:args.path,namespace:'local'}))
    build.onLoad({filter:/.*/,namespace:'local'},args=>({loader:'json',
      contents:JSON.stringify(args.path==='pereplet:sample'?{doc:sample,pictures}:icons(names))}))
  }
})
const shared={bundle:true,format:'esm',target:'chrome116',loader:{'.css':'text'},legalComments:'inline'}
fs.mkdirSync('dist/renderer',{recursive:true})
await build({...shared,format:'iife',entryPoints:['extension/preview.mjs'],plugins:[embed(['arrow-left','arrow-right'])],
            outfile:'dist/renderer/preview.js'})
if(process.argv.includes('--preview'))process.exit(0)
await build({...shared,entryPoints:['extension/app.mjs'],external:['./editor.mjs'],plugins:[embed(shapes)],
             outfile:dest+'app.js'})
const files=['index.html','start.js','binding.mjs','app.css','editor.mjs']
for(const name of files)fs.copyFileSync('extension/'+name,dest+name)
const key=read('extension/public-key.txt').trim()
write(dest+'manifest.json',JSON.stringify({...manifest,key},null,2))
for(const [lang,action,description] of [
  ['ru','Открыть Pereplet','Локальная библиотека презентаций с версиями, превью и переносом блоков в черновик HSE Design по вашему подтверждению.'],
  ['en','Open Pereplet','Local presentation library with version history, previews and user-confirmed transfers to HSE Design drafts.']
]){
  fs.mkdirSync(dest+'_locales/'+lang,{recursive:true})
  const file='_locales/'+lang+'/messages.json'
  files.push(file)
  write(dest+file,JSON.stringify({action:{message:action},description:{message:description}},null,2))
}
for(const size of [16,32,48,128]){
  const file='icon'+size+'.png'
  const source=svg('panels-top-left').replace('currentColor','#142219').replace('viewBox="0 0 24 24"','viewBox="-4 -4 32 32"')
  write(dest+file,new Resvg(source,{fitTo:{mode:'width',value:size},background:'#BDEFC8'}).render().asPng())
  files.push(file)
}
const inter='node_modules/@fontsource-variable/inter/'
const fontCSS=read(inter+'wght.css').split('}').filter(css=>/inter-(?:cyrillic|latin)(?:-ext)?-wght-normal/.test(css)).join('}')+'}'
write(dest+'fonts.css',fontCSS.replaceAll('./files/','./'))
for(const [,font] of fontCSS.matchAll(/\.\/files\/([\w-]+\.woff2)/g)){
  fs.copyFileSync(inter+'files/'+font,dest+font)
  files.push(font)
}
write(dest+'NOTICE.txt',['Pereplet '+release.version,'HSE Design Agents · https://github.com/zhuravlevb/hsedesign-agents · a07ed8f',
 ...['lucide-static','@fontsource-variable/inter','lit-html','fflate'].map(pkg=>pkg+'\n'+read('node_modules/'+pkg+'/LICENSE'))].join('\n\n'))
const entries=Object.fromEntries([...files,'manifest.json','fonts.css','NOTICE.txt','app.js'].map(n=>[n,fs.readFileSync(dest+n)]))
const archive=items=>zipSync(items,{level:9,mtime:new Date('2024-01-01T00:00:00Z')})
write('dist/pereplet-extension.zip',archive(entries))
write('dist/pereplet-chrome-web-store.zip',archive({...entries,'manifest.json':Buffer.from(JSON.stringify(manifest,null,2))}))
console.log('Pereplet '+release.version+' · '+dest+'manifest.json · '+Object.keys(entries).length+' files')
