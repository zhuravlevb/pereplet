// Serialized with chrome.scripting.executeScript. Keep this function self-contained.
// Restrict operations to the active editor's own native API. Never return private
// request headers, account identifiers, signed URLs or raw site errors. Only snapshot
// and media return content, for an explicit reverse transfer from the bound tab.
export async function inEditor(job, realm = globalThis) {
  const {location, document, localStorage} = realm
  const reading = job.op === 'snapshot' || job.op === 'media'
  const article = reading && job.article === true
  class Stop extends Error {}
  function must(ok, msg) { if (!ok) throw new Stop(msg) }
  const changed = code => 'Не удалось распознать редактор [HSE-'+code+']. Обновите страницу черновика и откройте расширение заново.'
  const conflict = 'Проект изменился. Перенос остановлен. Сравните версии перед продолжением.'
  const delay = ms => new Promise(resolve=>setTimeout(resolve, ms))
  const id = job.project
  function guard() {
    must(location.origin === 'https://hsedesign.ru' && /^[a-f0-9]{32}$/i.test(id)
      && (article ? /^\/project\/(?:[^/]+-)?([0-9a-f]{32})\/?$/i.exec(location.pathname)?.[1] === id
        : location.pathname.replace(/\/$/,'') === '/edit/' + id), 'Вкладка открыла другую страницу. Вернитесь к черновику и нажмите значок Pereplet.')
    if (!article) must(document.querySelector('#root .project-edit-longread'), 'Откройте редактируемый лонгрид и дождитесь его загрузки.')
  }
  async function deadline(p, ms) {
    let timer
    try {
      return await Promise.race([p, new Promise((_,reject)=>{
        timer=setTimeout(()=>reject(new Stop('Сайт не ответил вовремя. Проверьте, что сохранилось в черновике.')),ms)
      })])
    } finally { clearTimeout(timer) }
  }
  try {
    guard()
    must(reading || ['inspect','upload','append','verify'].includes(job.op), 'Такой операции нет.')
    // Use the site's loaded modules. Check stable code markers before calling
    // them. No persistent hook, patched fetch, eval, or arbitrary request method.
    let load
    const chunks = realm.webpackChunkburgundy_geography_desktop
    must(Array.isArray(chunks),changed('RUNTIME'))
    const request = [['hse-draft-' + crypto.randomUUID()],{}, r => { load = r }]
    chunks.push(request)
    if (chunks.at(-1) === request) chunks.pop()
    must(typeof load === 'function' && load.m, changed('RUNTIME'))
    // Rspack renumbers factories when the site is rebuilt. Match the three
    // roles in one pass, without executing candidates or guessing on ties.
    const signatures = [
      ['API', ['.ProjectAPI=', '.Endpoints=', '/api/project/Get', '/longreads', '/geograffee']],
      ['BLOCKS', ['api/post/AddMany', 'api/post/GetMany', 'addLongReadPost', 'addManyLongReadPost']],
      ['UPLOADER', ['.BRGUploader=', '/upload/', 'uploadURL']]
    ]
    if (reading) signatures.length = 1
    const found = new Map()
    for (const [key, factory] of Object.entries(load.m)) {
      if (typeof factory !== 'function') continue
      const source = Function.prototype.toString.call(factory)
      for (const [role, markers] of signatures) {
        if (!markers.every(marker => source.includes(marker))) continue
        must(!found.has(role), changed(role+'-AMBIGUOUS'))
        found.set(role, key)
      }
    }
    for (const [role] of signatures) must(found.has(role), changed(role))
    must(new Set(found.values()).size === signatures.length, changed('LAYOUT'))
    function published(role, select) {
      try { return select(load(found.get(role))) }
      catch { throw new Stop(changed(role+'-EXPORT')) }
    }
    const {API,Endpoints,ProjectAPI} = published('API', m => m || {})
    must(typeof API?.request === 'function' && typeof ProjectAPI?.Get === 'function',changed('API-EXPORT'))
    must(Endpoints?.longread==='https://api.mediiia.ru/longreads'
      && Endpoints.geograffee==='https://api.mediiia.ru/geograffee'
      && Endpoints.uploader==='https://uploader.mediiia.ru',changed('ENDPOINTS'))
    const native = !reading && published('BLOCKS', m => m.A())
    must(reading || typeof native?.addLongReadPost === 'function' && native.addLongReadPost.length===3 &&
      typeof native.addManyLongReadPost === 'function' && native.addManyLongReadPost.length===19,changed('BLOCKS-SIGNATURE'))
    const BRGUploader = !reading && published('UPLOADER', m => m.BRGUploader)
    must(reading || typeof BRGUploader?.create === 'function',changed('UPLOADER-EXPORT'))
    async function read(responsePromise) {
      const res = await responsePromise
      must(res.ok, 'Редактор отклонил чтение. HTTP ' + res.status + '. Проверьте вход в аккаунт.')
      return res.json()
    }
    function draft(p) {
      must(p?.projectId===id && /^[a-f0-9]{32}$/i.test(p.longreadId) && p.status === 0, 'Откройте неопубликованный черновик.')
      must(!p.isBook && !p.isPaidContent && !p.isProtected && !p.isBilingual &&
        ['container','fluid'].includes(p.projectType || p.longread?.viewType || 'container') &&
        !(p.teams||[]).some(t=>t?.moderationType===3) &&
        !(p.contexts||[]).some(c=>/lmsproject|lmshseproject/i.test(c)),
        'Для импорта нужен обычный одноязычный лонгрид без ограничений доступа, вне LMS.')
      must(!p.coAuthorIds?.length, 'Добавьте соавторов после импорта, чтобы избежать одновременных правок.')
    }
    const project = await deadline(read(ProjectAPI.Get({idProject:id})),20000)
    if (reading) {
      must(project?.projectId === id && /^[a-f0-9]{32}$/i.test(project.longreadId) &&
        (article ? [1,10].includes(project.status) : [0,1,10].includes(project.status)) &&
        !project.isPaidContent && !project.isProtected && !project.isBilingual &&
        !project.isBook, 'Не удалось прочитать обычный одноязычный проект.')
    } else draft(project)
    const lgid=project.longreadId
    const title=String(project.title?.find(x=>x.lang?.toLowerCase()==='ru')?.name || '').slice(0,150)
    async function getRows() {
      const req=API.request().endpoint(Endpoints.longread).url('api/post/GetMany')
        .addQuery('idUser','2').addQuery('idLongread',lgid)
      // The site's own read signature, if supplied, stays in this tab.
      if (project.longreadSign) req.headers({Sign:project.longreadSign})
      const rows=await deadline(read(req.get().send()),20000)
      must(Array.isArray(rows) && rows.every((r,i)=>r.longreadId===lgid && r.postId && r.position===i),conflict)
      return rows
    }
    async function fingerprint(rows) {
      // Ignore asynchronously generated image renditions. Keep attachment identity and order.
      const fields=rows.map(r=>[r.postId,r.position,r.style,r.text,r.caption,r.anchorText,r.color,
        r.attachments?.map(a=>[a.postAttachmentId,a.fileContainerId,a.description])])
      const data=JSON.stringify([id,lgid,project.authorId,project.creatorId,project.projectType,project.status,title,fields])
      const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(data))
      return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('')
    }
    const rows=await getRows()
    const stamp=await fingerprint(rows)
    if (reading) {
      guard()
      const safeID = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(value)
      const identity = a => a?.fileContainerId || a?.file?.fileId || a?.postAttachmentId
      if (job.op === 'media') {
        must(job.stamp === stamp && safeID(job.fileId), conflict)
        const item = rows.flatMap(r=>r.attachments||[]).find(a=>identity(a)===job.fileId)
        const reason = 'Не удалось получить копию изображения с площадки.'
        must(Array.isArray(item?.files),reason)
        // Accept only an actual, unsigned HTTPS rendition returned by GetMany.
        // Never reconstruct a file URL or forward an editor credential.
        const urls = item.files.flatMap(f=>typeof f==='string'?[f]:Object.values(f||{}))
          .filter(v=>typeof v==='string' && /^https:\/\/files\.mediiia\.ru\/[^\s?#]+\.(?:png|gif|jpe?g)$/i.test(v))
        must(urls.length,reason)
        const res = await deadline(fetch(urls[0],{credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',
          signal:AbortSignal.timeout(25000)}),26000)
        must(res.ok && Number(res.headers.get('content-length')||0)<=16777216,reason)
        const mime = res.headers.get('content-type')?.split(';')[0]
        must(['image/png','image/jpeg','image/gif'].includes(mime), reason)
        const reader=res.body.getReader()
        let binary=''
        try {
          while(true){
            const part=await reader.read()
            if(part.done)break
            must(binary.length+part.value.byteLength<=16777216,reason)
            for(let i=0;i<part.value.length;i+=16384)binary+=String.fromCharCode(...part.value.subarray(i,i+16384))
          }
        }finally{await reader.cancel().catch(()=>{})}
        return {ok:true,base64:btoa(binary),mime}
      }
      let writable = false
      if(!article && project.status===0) {
        try { draft(project); writable=!!localStorage.getItem('userId') } catch { /* read-only */ }
      }
      must(rows.length<=1000 && new Set(rows.map(r=>r.postId)).size===rows.length,conflict)
      const blocks=rows.map(r=>{
        must(safeID(r.postId),conflict)
        const values=[r.style,r.text,r.caption,r.anchorText,r.color].map(v=>String(v??''))
        must(values.every(s=>s.length<=10000),conflict)
        const [style,text,caption,anchor,color]=values
        const attachments=(r.attachments||[]).map(a=>safeID(identity(a))?identity(a):null)
        return {remoteId:r.postId,style,text,caption,anchor,color,attachments}
      })
      return {ok:true,stamp,title,count:rows.length,writable,status:project.status,blocks}
    }
    if(job.op==='inspect') {
      must(rows.length===0,'В лонгриде уже есть блоки ('+rows.length+'). Импорт возможен только в пустой черновик.')
      return {ok:true,stamp,title,count:0}
    }
    must(job.stamp===stamp && job.count===rows.length,conflict)
    if(job.op==='verify') return {ok:true,count:rows.length,stamp}
    guard()
    const fileId = v => typeof v==='string' && /^[A-Za-z0-9_-]{1,160}$/.test(v)
    if(job.op==='upload') {
      const {mime,name,base64}=job.file
      must(['image/jpeg','image/png','image/gif'].includes(mime) && base64.length <= 22369624, 'Проверьте размер и формат изображения.')
      const bin=atob(base64)
      const bytes=new Uint8Array(bin.length)
      for(let i=0;i<bytes.length;i++) bytes[i]=bin.charCodeAt(i)
      const file=new File([bytes],name,{type:mime})
      let uploader
      const host=document.createElement('div')
      try {
        const uploaded=await deadline(new Promise((resolve,reject)=>{
          uploader=BRGUploader.create(()=>host,resolve)
          uploader.uppy.on('upload-error',()=>reject(new Stop('Сервер отклонил файл.')))
          uploader.uppy.on('error',()=>reject(new Stop('Не удалось загрузить файл.')))
          uploader.upload(file)
        }),120000)
        must(fileId(uploaded),'Загрузчик не вернул идентификатор файла.')
        return {ok:true,fileId:uploaded}
      } finally { uploader?.uppy?.close?.() }
    }
    const {style,text,anchor,caption,color,ids,format='plain'}=job.block
    const html=format==='html' && style==='normal'
    let titleText=text
    if(html){
      const stack=[]
      must(typeof text==='string' && text.length<=2400, 'Проверьте длину HTML.')
      titleText=''
      for(const [i,t] of text.split(/(<\/?(?:h3|b|strong|em|i)>|<br>|<\/(?:a|span)>|<span style=" *(?:font-weight *: *[1-9]00|background(?:-color)? *: *#[a-fA-F0-9]{6}) *;? *">|<a href="https:\/\/[^\s\x00-\x1f\x7f<>"'\\]+?"(?: target="_blank" rel="(?:noopener noreferrer|noreferrer noopener)")?>)/g).entries()){
        if(!(i%2)){
          must(!/[<>\u0000-\u0008\u000b\u000c\u000e-\u001f]|&(?:#|[A-Za-z][A-Za-z0-9]*;)/.test(t),'Недопустимый HTML.')
          titleText+=t
        }else if(t==='<br>')titleText+='\n'
        else if(t.startsWith('</')){
          const last=stack.pop()
          must(last && last.tag===t.slice(2,-1) && titleText.slice(last.start).trim(),'Проверьте парные теги HTML.')
          if(t==='</h3>')titleText+='\n'
        }else{
          const tag=t.slice(1,-1).split(' ')[0]
          if(tag==='a'){
            const href=t.split('"')[1]
            let url
            try {url=new URL(href)} catch {throw new Stop('Проверьте ссылку HTTPS.')}
            must(/^https:\/\/[^/?#@\s]+(?:[/?#]|$)/u.test(href) && url.protocol==='https:' &&
              url.hostname && !url.username && !url.password &&
              !/&(?:#|[A-Za-z][A-Za-z0-9]*;)/u.test(href),'Проверьте ссылку HTTPS.')
          }
          must((tag!=='h3'||!stack.length)&&!stack.some(a=>a.tag===tag),'Неверная вложенность тегов.')
          stack.push({tag,start:titleText.length})
        }
      }
      must(!stack.length && titleText.trim(),'Пустой или незавершённый HTML.')
      titleText=titleText.trim()
    }
    must(['normal','colored','image','slider','two_pictures'].includes(style) &&
      (format==='plain'||html) && ids.every(fileId) && [titleText,anchor,caption].every(s=>typeof s==='string'&&!/[<>]/.test(s)) &&
      caption.length<=200 && anchor.length<=60 && text.length <= (style==='colored'?800:2400) &&
      (style==='colored'?/^#[0-9a-f]{6}$/i.test(color):color==='white'), 'Недопустимый формат блока.')
    const multi=style==='slider'||style==='two_pictures'
    must(multi ? ids.length>=2 && ids.length<=(style==='slider'?15:2) :
      style==='image'?ids.length===1:!ids.length && text.length>0, 'Проверьте число вложений.')
    const position=rows.length
    const titlePosition=caption?'caption-bottom':'inside'
    // Same non-secret author field as the site's own form, never sent to the extension.
    const userId=localStorage.getItem('userId')
    must(userId, 'Войдите в HSE Design.')
    const attachments=ids.map(id=>({id,text:'',caption:''}))
    const extra=[{name:'projectId',value:id}]
    guard()
    await deadline(new Promise((resolve,reject)=>{
      const fail=()=>reject(new Stop('Редактор не подтвердил добавление блока.'))
      const done=result=>{
        if (result?.error || result?.errors || Number(result?.status)>=400) fail()
        else resolve()
      }
      if(multi) {
        native.addManyLongReadPost(attachments,userId,lgid,false,'','','white',position,
          undefined,undefined,style,caption,titlePosition,anchor,false,done,fail,false,extra)
      } else {
        native.addLongReadPost({
          id:userId,lgid,style,num:position,title:titleText,text,color,isFL:false,
          imgCaption:caption,caption,titlePosition,anchorText:anchor,projectIds:[],buttons:[],
          imageid:ids[0]||'',attachmentsData:'',additionalInfo:extra,useRating:false,ratings:{}
        },done,fail)
      }
    }),45000)
    const clean = s=>String(s??'').normalize('NFC').replace(/\s+/gu,' ').trim()
    const markup = s=>html?clean(String(s??'').replace(/<br\s*\/?>/gi,'<br>').replace(/<(\/?)strong>/gi,'<$1b>').replace(/<(\/?)i>/gi,'<$1em>').replace(/&nbsp;/gi,' ')):clean(s)
    for (const wait of [0,650,1600,3200,5000]) {
      if(wait) await delay(wait)
      guard()
      const next=await getRows()
      must(next.length>=position && next.length<=position+1 && await fingerprint(next.slice(0,position))===stamp,conflict)
      if(next.length===position) continue
      const saved=next[position]
      must(saved.style===style && (style!=='colored'||saved.color?.toLowerCase()===color.toLowerCase()),conflict)
      if ((saved.attachments?.length||0)!==ids.length) continue
      must(ids.every((file,i)=>{
        const attachment=saved.attachments[i]
        return attachment?.fileContainerId === file || attachment?.file?.fileId===file
      }), 'Не удалось сверить порядок вложений. Проверьте черновик.')
      must(markup(saved.text)===markup(text) && clean(saved.caption)===clean(caption) &&
        clean(saved.anchorText)===clean(anchor),'Содержимое блока отличается от плана. Проверьте текст, подпись и пункт меню.')
      return {ok:true,count:next.length,stamp:await fingerprint(next)}
    }
    throw new Stop('Блок пока не появился целиком. Проверьте черновик вручную перед повтором.')
  } catch(e) {
    return {ok:false,error:e instanceof Stop ? e.message : 'Редактор не подтвердил запись. Проверьте черновик и соединение.'}
  }
}
