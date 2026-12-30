"""Verify the three quote designs against the editor at the reference's 2× scale."""

import base64

from extension_e2e import EXTENSION_ORIGIN, SCREENS, expect, run


def scenario(page, service, settings):
    page.set_viewport_size({"width": 1440, "height": 920})
    page.goto(EXTENSION_ORIGIN + "/index.html")
    page.locator("input[name=key]").wait_for()
    clip = page.evaluate("""async ()=>{
      const host=document.createElement('pereplet-preview')
      Object.assign(host.style,{width:'902.08px',position:'fixed',left:'0',top:'0',zIndex:3000})
      document.body.append(host)
      host.data={doc:{blocks:['type2','type1','type3'].map(marks=>({
        type:'quote', text:'цитата 123 123', author:'автор', marks, color:'#000000'
      }))},images:new Map()}
      await document.fonts.ready
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
      return {x:0,y:0,width:Math.ceil(host.offsetWidth),height:host.offsetHeight,scale:2}
    }""")
    group = page.locator("pereplet-preview blockquote")
    expect(group).to_have_count(3)
    for i, style in enumerate(["type2", "type1", "type3"]):
        block = group.nth(i)
        expect(block.locator("p")).to_have_text("цитата 123 123")
        expect(block.locator("footer")).to_have_css("text-align", "right")
        expect(block.locator("svg")).to_have_count(2 if i < 2 else 0)
        box = block.bounding_box()
        words = block.locator("p").bounding_box()
        # Include the Inter side bearings when measuring the complete line.
        width = block.locator("p").evaluate("""p=>{
          const range=document.createRange()
          range.selectNodeContents(p)
          return range.getBoundingClientRect().width
        }""")
        assert abs(width - 371) < 3, width
        by = block.locator("footer strong").bounding_box()
        assert abs(box["width"] - 888) < 1 and abs(box["height"] - 170) < 1, box
        assert abs(words["x"] - box["x"] - (96 if i < 2 else 36)) < 1
        assert abs(box["x"] + 888 - by["x"] - by["width"] - (165 if i < 2 else 105)) < 1
        if i < 2:
            a, b = [block.locator("svg").nth(k).bounding_box() for k in (0, 1)]
            assert abs(a["width"] - 36) < 1 and abs(a["height"] - (40 if i == 0 else 27)) < 1
            assert abs(a["y"] - box["y"] - 36) < 1
            assert abs(box["y"] + 170 - b["y"] - b["height"] - 86) < 1
        print(style, box, words, flush=True)
    session = page.context.new_cdp_session(page)
    data = session.send("Page.captureScreenshot", {"format": "png", "clip": clip})["data"]
    (SCREENS / "quotes.png").write_bytes(base64.b64decode(data))
    session.detach()


if __name__ == "__main__":
    run(scenario)
