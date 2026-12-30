// Adapted from HSE Design Agents app.mjs. Shared by the extension and the
// optional Playwright check. Project markup is tokenised, never parsed as HTML.
import {richParts, foreground} from './model.mjs'
import {icon} from './icons.mjs'
import css from './preview.css'

function node(tag,text,cls){
  const element=document.createElement(tag)
  if(text!==undefined)element.textContent=text
  if(cls)element.className=cls
  return element
}
function richNode(text){
  const out=node('div',undefined,'rich')
  let current=out
  for(const [i,p] of richParts(text).parts.entries()){
    if(!(i%2))current.append(document.createTextNode(p))
    else if(p.startsWith('</'))current=current.parentNode
    else{
      const child=node(p.slice(1,-1))
      current.append(child)
      if(p!=='<br>')current=child
    }
  }
  return out
}
function picture(name,images,missing){
  const url=images.get(name)
  if(!url || !/^(?:blob:|data:image\/(?:jpeg|png|gif);base64,)/.test(url))return node('div',missing+' · '+name,'missing')
  const im=node('img')
  im.src=url
  im.alt=name
  im.onerror=()=>im.replaceWith(node('div',missing+' · '+name,'missing'))
  return im
}
function arrow(title,shape,onClick){
  const button=node('button')
  button.title=title
  button.setAttribute('aria-label',title)
  button.onclick=onClick
  button.append(icon(shape))
  return button
}
class Presentation extends HTMLElement {
  constructor(){
    super()
    this.attachShadow({mode:'open'})
    this.positions=new Map()
  }
  set data(options) {
    const {doc,images,language='ru',onBlock,compact=false}=options
    const en=language==='en'
    const missing=en?'Missing image':'Нет изображения'
    if(this.last?.doc===doc && this.last.images===images && this.last.language===language &&
       !!this.last.onBlock===!!onBlock && !!this.last.compact===compact)return
    this.last=options
    const paper=node('article',undefined,compact?'compact':'')
    const pic=name=>picture(name,images,missing)
    if(!compact && doc.title)paper.append(node('h1',doc.title))
    doc.blocks.forEach((b,i)=>{
      const part=node('section')
      part.dataset.index=i
      if(onBlock){
        part.tabIndex=0
        part.role='button'
        part.setAttribute('aria-label',(en?'Edit block ':'Изменить блок ')+(i+1))
        part.onclick=e=>{if(!e.target.closest('button'))onBlock(i)}
        part.onkeydown=e=>{
          if(e.target===part && ['Enter',' '].includes(e.key)){e.preventDefault();onBlock(i)}
        }
      }
      try{
        if(b.type==='heading'){
          const h=node('h2',b.text)
          const color=/^#[\da-f]{6}$/i.test(b.color)?b.color:'#151515'
          h.style.backgroundColor=color;h.style.color=foreground(color)
          part.append(h)
        }else if(b.type==='text'){
          part.append(b.format==='html'?richNode(b.text):node('p',b.text))
        }else if(b.type==='slider' && b.files?.length){
          const view=node('div'), ctl=node('div',undefined,'frame'), pos=node('span')
          let j=this.positions.get(b.id||i)||0
          const slide=step=>{
            j=(j+step+b.files.length)%b.files.length
            this.positions.set(b.id||i,j)
            view.replaceChildren(pic(b.files[j]))
            pos.textContent=(j+1)+' / '+b.files.length
          }
          pos.setAttribute('aria-live','polite')
          ctl.append(arrow(en?'Previous image':'Предыдущий кадр','arrow-left',()=>slide(-1)),pos,
                     arrow(en?'Next image':'Следующий кадр','arrow-right',()=>slide(1)))
          slide(0);part.append(view,ctl)
        }else if(['image','pair'].includes(b.type) && b.files?.length){
          const row=node('div',undefined,b.type)
          b.files.forEach(n=>row.append(pic(n)))
          part.append(row)
        }else throw Error('unsupported')
        if(b.caption)part.append(node('figcaption',b.caption))
      }catch{part.append(node('div',(en?'Check block ':'Проверьте блок ')+(i+1),'missing'))}
      paper.append(part)
    })
    this.shadowRoot.replaceChildren(node('style',css),paper)
  }
  reveal(index){
    const target=this.shadowRoot.querySelectorAll('section')[index]
    target?.scrollIntoView({block:'center',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})
    this.shadowRoot.querySelector('.highlight')?.classList.remove('highlight')
    target?.classList.add('highlight')
  }
}
customElements.define('pereplet-preview',Presentation)
