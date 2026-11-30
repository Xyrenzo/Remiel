"""Contact sheet of stills: python grid.py out.jpg a.jpg b.jpg ... (2 columns)."""
import sys
from PIL import Image
ims = [Image.open(p).convert('RGB') for p in sys.argv[2:]]
w, h = ims[0].size
cols = 2
rows = (len(ims) + 1) // 2
g = Image.new('RGB', (w * cols, h * rows), (0, 0, 0))
for i, im in enumerate(ims):
    g.paste(im.resize((w, h)), ((i % cols) * w, (i // cols) * h))
g.save(sys.argv[1], quality=85)
