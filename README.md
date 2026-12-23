# HTML to Figma

Turn web pages and pictures of designs into editable Figma frames. Add a file, press Copy, then press Ctrl+V in Figma.

**Open it here: https://html-to-figma.html-to-figma.workers.dev**

Or here: https://abhishekcoding1.github.io/html-to-figma/

Nothing to install. It runs in your browser, best in Google Chrome or Microsoft Edge on a computer.

## What it does

**HTML to Figma**

- Add an HTML file, a whole folder or a ZIP, or paste a website link.
- Every HTML page in a ZIP becomes its own frame.
- Choose the size: desktop 1440, tablet 768 or mobile 390.
- Text, boxes, colours, images and icons arrive as separate layers that you can edit.

**Image to Figma**

- Add a PNG, JPG or WebP, or paste a screenshot.
- You get a frame of the same size, with editable text, boxes, icons and photos.
- Text is read from the picture, so check it once. A letter or a font can differ.

## How to use

1. Open the link above and add your file.
2. Convert it and press **Copy for Figma**.
3. Open your Figma file and press Ctrl+V on the canvas.

## Windows version

You can also run it on your own computer. You need Windows, [Node.js](https://nodejs.org) and Google Chrome.

1. Press **Code**, then **Download ZIP**, and unzip it.
2. Double-click `START.bat`. The first start needs the internet to install a few packages.
3. The app opens in your browser. Add your file, convert it and press **Copy for Figma**.
4. Open your Figma file and press Ctrl+V on the canvas.

## Good to know

- Your files are converted in your own browser. They are not uploaded.
- A website link is read through a small relay on Cloudflare, because browsers do not let one site read another. Sites that are drawn only with JavaScript, or that block tools, may not work.
- Does your design use a font from your computer, such as Segoe UI? Press **Use my fonts** to get the exact letters.
- A picture from another website can be missing when that website blocks it. Put the picture in your ZIP instead.
- If Figma does not have a font, the text still looks right, but Figma asks you to pick another font when you edit it.
- An HTML file needs its CSS and images too, so a ZIP or the whole folder works best.
- For React, Vite or Next projects, run the build first and add the `dist`, `build` or `out` folder.

The fonts and text-reading models that come with the app have their own licences. They are listed in `app/engine/image/THIRD-PARTY.txt` and `app/engine/fonts/Inter-LICENSE.txt`.
