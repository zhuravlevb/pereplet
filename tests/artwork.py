from io import BytesIO

from PIL import Image


def picture(size=(1140, 1600), kind="JPEG", color="#3a5cc8", orientation=1):
    output = BytesIO()
    exif = Image.Exif()
    exif[274] = orientation
    Image.new("RGB", size, color).save(output, format=kind, exif=exif)
    return output.getvalue()
