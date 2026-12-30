// Loaded on the author's first 3D interaction. No external viewer, remote
// textures, Draco decoder, user script or animation loop is needed.
import {
  Box3,
  Vector3,
  Sphere,
  Scene,
  DirectionalLight,
  HemisphereLight,
  LoadingManager,
  PerspectiveCamera,
  WebGLRenderer,
  SRGBColorSpace,
} from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { SVGRenderer } from 'three/addons/renderers/SVGRenderer.js'

function release(root) {
  const done = new Set()
  root.traverse((obj) => {
    const materials = Array.isArray(obj.material) ? obj.material : [obj.material]
    for (const material of materials.filter(Boolean)) {
      for (const value of Object.values(material)) {
        if (value?.isTexture && !done.has(value)) {
          value.dispose()
          value.image?.close?.()
          done.add(value)
        }
      }
      if (!done.has(material)) material.dispose()
      done.add(material)
    }
    if (obj.geometry && !done.has(obj.geometry)) {
      obj.geometry.dispose()
      done.add(obj.geometry)
    }
  })
}
function localSource(value) {
  if (value.startsWith('blob:' + location.origin + '/')) return value
  if (/^data:(?:application\/(?:octet-stream|gltf-buffer)|image\/(?:png|jpeg|webp));base64,/i.test(value))
    return value
  throw Error('external')
}
async function load(url, name, signal) {
  if (!url.startsWith('blob:' + location.origin + '/')) throw Error('source')
  const response = await fetch(url, { signal, credentials: 'omit' })
  if (!response.ok) throw Error('unavailable')
  const buffer = await response.arrayBuffer()
  if (signal.aborted) throw Error('stopped')
  const manager = new LoadingManager()
  manager.setURLModifier(localSource)
  if (/\.glb$/i.test(name)) return (await new GLTFLoader(manager).parseAsync(buffer, '')).scene
  if (/\.fbx$/i.test(name)) return new FBXLoader(manager).parse(buffer, '')
  throw Error('model')
}
function renderer(faceCount) {
  const canvas = document.createElement('canvas')
  const options = { antialias: true, alpha: true, preserveDrawingBuffer: true, powerPreference: 'low-power' }
  const context = canvas.getContext('webgl2', options)
  if (context) {
    const engine = new WebGLRenderer({ ...options, context, canvas })
    engine.setPixelRatio(Math.min(devicePixelRatio, 2))
    engine.outputColorSpace = SRGBColorSpace
    return engine
  }
  // Chromium on a device with no GPU can still rotate small meshes.
  if (faceCount > 16000) throw Error('gpu')
  const engine = new SVGRenderer()
  engine.setQuality('high')
  return engine
}

export async function viewMesh(stage, url, name, signal) {
  const object = await load(url, name, signal)
  const scene = new Scene()
  scene.add(object)
  let view, controls, resize
  const dispose = () => {
    resize?.disconnect()
    controls?.dispose()
    release(scene)
    view?.dispose?.()
    view?.forceContextLoss?.()
    view?.domElement.remove()
  }
  if (signal.aborted || !stage.isConnected) {
    dispose()
    return
  }
  try {
    let faces = 0
    const lights = []
    object.traverse((node) => {
      if (node.isLight) lights.push(node)
      if (!node.isMesh) return
      if (!node.geometry.attributes.normal) node.geometry.computeVertexNormals()
      faces += (node.geometry.index || node.geometry.attributes.position).count / 3
    })
    for (const light of lights) light.removeFromParent()
    if (!faces || faces > 8000000) throw Error('size')
    const bounds = new Box3().setFromObject(object)
    const { center, radius } = bounds.getBoundingSphere(new Sphere())
    if (!(Number.isFinite(radius) && radius > 0)) throw Error('bounds')
    object.position.sub(center)
    const camera = new PerspectiveCamera(35, 1, radius / 300, radius * 200)
    const key = new DirectionalLight(0xfffaf1, 2.35)
    key.position.set(1, 2, 2)
    const rim = new DirectionalLight(0xd0e6ff, 1.3)
    rim.position.set(-1, 1, -1)
    scene.add(new HemisphereLight(0xffffff, 0x9ca6b7, 1.8), key, rim)
    view = renderer(faces)
    const element = view.domElement
    element.tabIndex = 0
    element.setAttribute('aria-label', name)
    stage.append(element)
    const paint = () => view.render(scene, camera)
    const reset = () => {
      const distance = (radius * 1.12) / Math.sin((camera.fov * Math.PI) / 360) / Math.min(1, camera.aspect)
      camera.position.copy(new Vector3(0.5, 0.31, 1).normalize().multiplyScalar(distance))
      camera.lookAt(0, 0, 0)
      controls?.target.set(0, 0, 0)
      controls?.update()
      paint()
    }
    const size = () => {
      const w = Math.max(stage.clientWidth, 1),
        h = Math.max(stage.clientHeight, 1)
      view.setSize(w, h)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      paint()
    }
    size()
    reset()
    controls = new OrbitControls(camera, element)
    controls.enablePan = false
    controls.minDistance = radius * 0.4
    controls.maxDistance = radius * 20
    controls.addEventListener('change', paint)
    element.addEventListener(
      'keydown',
      (e) => {
        const turns = {
          ArrowUp: [0, -0.16],
          ArrowDown: [0, 0.16],
          ArrowLeft: [-0.16, 0],
          ArrowRight: [0.16, 0],
        }
        if (Object.hasOwn(turns, e.key)) {
          const [x, y] = turns[e.key]
          object.rotateOnWorldAxis(new Vector3(0, 1, 0), x)
          object.rotateOnWorldAxis(new Vector3(1, 0, 0), y)
        } else if (['+', '=', '-'].includes(e.key)) {
          camera.position.multiplyScalar(e.key === '-' ? 1.12 : 0.9)
          controls.update()
        } else if (e.key === 'Home') {
          object.quaternion.copy(initial)
          reset()
        } else return
        e.preventDefault()
        e.stopPropagation()
        paint()
      },
      { signal },
    )
    const initial = object.quaternion.clone()
    resize = new ResizeObserver(size)
    resize.observe(stage)
    signal.addEventListener('abort', dispose, { once: true })
    stage.dataset.renderer = element.localName
    element.focus({ preventScroll: true })
  } catch (error) {
    dispose()
    throw error
  }
}
