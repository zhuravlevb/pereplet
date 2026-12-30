import {render} from 'lit-html'
import './preview.mjs'
import {api,useKey} from './api.mjs'
import {s,nav,html,nothing,act,ib,btn,toast,back,notice,pathDialog,clipboard,closeMenus,release,l,t,icon} from './ui.mjs'
import {setLanguage,explain} from './i18n.mjs'
import {library,libraryView} from './library.mjs'
import {projectView,saveChanges,openProject,changePage} from './project.mjs'
import {activityView,transferView,prepareTransfer,pull,journal} from './transfer-view.mjs'

const root=document.getElementById('app')
const theme=matchMedia('(prefers-color-scheme: dark)')
const apple=/Mac|iPhone|iPad/.test(navigator.platform)
const windows=/Win/.test(navigator.platform)
document.documentElement.classList.toggle('apple',apple)
function apply(){
  setLanguage(s.lang)
  document.documentElement.dataset.theme=s.theme==='auto'?(theme.matches?'dark':'light'):s.theme
}
function preference(name,value){
  s[name]=value
  chrome.storage.local.set({[name]:value})
  apply()
  draw()
}
function home(){
  if(s.running)return
  act(async()=>{
    s.trash=false
    s.view='library'
    s.offline=false
    if(s.key)await library()
    else{release();s.ready=false}
    window.scrollTo(0,0)
  })
}
async function connect(value){
  if(!value.trim())return
  return act(async()=>{
    useKey(value)
    await api.capabilities()
    await chrome.storage.local.set({key:value.trim()})
    s.key=true;s.search='';s.trash=false
    await library()
  })
}
function settings(){
  if(s.running)return
  s.view='settings'
  window.scrollTo(0,0)
  draw()
}
function textStatus(label,on,off=l('off')){
  return html`<div class="row config-row"><strong>${label}</strong>
    <span class="row">${icon(on?'circle-check':'circle-dashed')}${on?l('ready'):off}</span></div>`
}
const setting=(name,label,values)=>html`<div class="row config-row">
  <strong>${label}</strong><div class="segmented">
    ${values.map(([value,nameText,glyph])=>html`<button type="button" class=${s[name]===value?'selected':''} aria-pressed=${s[name]===value}
       @click=${()=>preference(name,value)}>${glyph?icon(glyph):nothing}${nameText}</button>`)}
  </div></div>`
const command=str=>html`<div class="command"><code>${str}</code>
   ${ib('copy',t('Скопировать команду','Copy command'),()=>clipboard(str))}</div>`
function settingsView(){
  const start=windows?'.\\start.bat':'./start.sh'
  return html`<main class="container preferences">
    <div class="row hero"><h1>${l('settings')}</h1>${back(l('library'),home)}</div>
    <div class="settings-grid">
      <section class="surface-pane notes">
        <h2>${t('Интерфейс','Appearance')}</h2>
        ${setting('theme',l('theme'),[['light',l('light'),'sun'],['dark',l('dark'),'moon'],['auto',l('auto'),'monitor']])}
        ${setting('lang',t('Язык','Language'),[['ru','Русский'],['en','English'],['auto',t('Авто','Auto')]])}
        <p>${t('Выбор языка не меняет тексты презентаций.','Language preferences leave presentation content intact.')}</p>
      </section>
      <section class="surface-pane notes">
        <h2>${l('server')}</h2>
        ${textStatus('127.0.0.1:8765',s.ready,l('offline'))}
        <p>${t('Откройте Docker Desktop. В папке Pereplet запустите команду и откройте extension.key по пути из терминала.',
          'Start Docker Desktop. Run this command in the Pereplet folder, then open extension.key at the path printed in your terminal.')}</p>
        ${command(start)}
        <form class="key-form" @submit=${e=>{e.preventDefault();connect(e.target.elements.key.value)}}>
          <input type="password" name="key" autocomplete="off" placeholder=${s.key?t('Новый ключ','New key'):'extension.key'} aria-label="extension.key" required>
          <button type="submit" class="primary">${t('Подключить','Connect')}</button>
        </form>
        ${s.key?btn('unplug',t('Забыть ключ','Forget key'),()=>act(async()=>{
          await chrome.storage.local.remove('key');useKey('');s.ready=false;s.key=false;s.caps=null;s.error='';s.items=[];s.doc=null;release()
        }),'quiet'):nothing}
      </section>
      <section class="surface-pane notes">
        <h2>${t('Папки библиотек','Library folders')}</h2>
        ${s.caps?.libraries.map(lib=>html`<div class="row config-row">
           <span class="row">${icon(lib.available?'folder':'hard-drive')}<span>${lib.path}<small>${lib.id} · ${lib.available?l('online'):l('offline')}</small></span></span>
           ${ib('copy',l('path'),()=>clipboard(lib.path))}</div>`)}
        <p>${t('Добавляйте и отключайте папки на компьютере. Сервис видит только подключённые библиотеки. Отключение сохраняет файлы.',
          'Manage folders on your computer. Only connected libraries are mounted. Disconnecting preserves your files.')}</p>
        ${command(start+' library add '+(windows?'"D:\\Projects"':'"$HOME/Projects"'))}
        ${command(start+' library remove <id>')}
      </section>
      <section class="surface-pane notes">
        <h2>${t('Локальные инструменты','Local tools')}</h2>
        ${textStatus('MCP',s.ready&&s.caps?.mcp)}
        <p>${t('Подключите скилл и MCP к Codex или Claude Code. Установщик покажет список изменений до записи.',
          'Connect the skill and MCP to Codex or Claude Code. Review the files before applying changes.')}</p>
        ${command(start+' agents install')}
        ${textStatus('Playwright',s.ready&&s.caps?.browser)}
        <p>${t('Включите модуль для визуальной проверки. Чтобы снимать сайты, укажите разрешённые адреса в настройках запуска.',
          'Enable the module for visual checks. To capture websites, allow their origins at startup.')}</p>
        ${command(start+' browser '+(s.caps?.browser?'off':'on'))}
      </section>
    </div>
  </main>`
}
function header(){
  const isDark=document.documentElement.dataset.theme==='dark'
  return html`<header class="topbar"><div class="container row">
    <button class="brand" type="button" @click=${home} ?disabled=${s.running}>Pereplet</button>
    <nav class="row">
      ${s.ready?html`
        <button class="connected quiet" @click=${settings} title=${l('server')} ?disabled=${s.running}><span class="light"></span>${l('server')}</button>
        ${btn('history',l('journal'),journal,'journal-link quiet '+(s.view==='journal'?'current':''),s.running)}
        <span class="divider"></span>`:nothing}
      ${ib(isDark?'sun':'moon',isDark?l('light'):l('dark'),()=>preference('theme',isDark?'light':'dark'),'quiet')}
      ${ib('settings',l('settings'),settings,'quiet '+(s.view==='settings'?'current':''),s.running)}
    </nav>
  </div></header>`
}
function draw(){
  const view={library:libraryView,project:projectView,settings:settingsView,journal:activityView,move:transferView}[s.view]
  document.title=(s.view==='project'?s.doc.meta.title:l(s.view==='move'?'transfer':s.view))+' · Pereplet'
  render(html`${header()}${view()}`,root)
}
Object.assign(nav,{render:draw,library,home,connect,settings,journal,saveChanges,path:pathDialog,
           open:openProject,changePage,transferView,prepareTransfer,pull})
theme.addEventListener('change',()=>{apply();draw()})
window.addEventListener('scroll',closeMenus,{passive:true})
window.addEventListener('resize',closeMenus)
window.addEventListener('beforeunload',event=>{
  if(s.running){event.preventDefault();event.returnValue=''}
})
document.addEventListener('keydown',e=>{
  if(s.running||document.querySelector('dialog[open]'))return
  if(e.key==='Escape'){
    if(document.querySelector('[popover]:popover-open'))return
    if(s.view!=='library')home()
  }
  if(e.key==='/'&&s.view==='library'&&!e.target.matches('input,textarea')){
    e.preventDefault();document.querySelector('input[type="search"]')?.focus()
  }
})
chrome.storage.onChanged.addListener((changes,area)=>{
  if(area==='session'&&changes.binding){
    s.binding=changes.binding.newValue||null
    if(s.running)return
    if(s.transfer?.mode==='hse' && !['run','resume'].includes(s.transfer.step)){
      s.transfer.step='select';s.transfer.selected=s.binding?.id;s.transfer.plan=null;s.transfer.error=''
    }
    draw()
  }
})
async function init(){
  const [{key,theme,lang},{binding}]=await Promise.all([chrome.storage.local.get(['key','theme','lang']),chrome.storage.session.get('binding')])
  Object.assign(s,{key:!!key,theme:theme||'auto',lang:lang||'auto',binding})
  apply()
  if(key){useKey(key);await act(library)}
  else draw()
}
init().catch(e=>{s.ready=false;draw();toast(explain(e),true)})
