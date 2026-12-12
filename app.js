const SITE_URL = "https://webendra.vercel.app";

const imageFrame = document.querySelector(".image-frame");
const name = document.querySelector("#character-name");
const previousButton = document.querySelector(".arrow--previous");
const nextButton = document.querySelector(".arrow--next");
const catalogueNumber = document.querySelector("#catalogue-number");
const shareButton = document.querySelector("#share-btn");
const copyImageButton = document.querySelector("#copy-image-btn");
const randomButton = document.querySelector("#random-btn");
const indexButton = document.querySelector("#index-btn");
const indexDialog = document.querySelector("#index-dialog");
const indexGrid = document.querySelector("#index-grid");
const indexCloseButton = document.querySelector("#index-close");
const toast = document.querySelector("#toast");
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const structuredData = document.querySelector("#structured-data");
const collectionStructuredData = JSON.stringify({
  "@context": "https://schema.org",
  "@type": "CollectionPage",
  name: "Webendra",
  url: `${SITE_URL}/`,
  description: "A small collection of things with -endra at the end.",
  author: {
    "@type": "Person",
    name: "Aalish Man Singh",
    url: "https://github.com/AalishMS",
  },
  mainEntity: {
    "@type": "ItemList",
    numberOfItems: characters.length,
    itemListElement: characters.map((character, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: character.name,
      url: `${SITE_URL}/character/${character.name.toLowerCase()}`,
    })),
  },
});

let currentIndex = getIndexFromPath();
let displayedIndex = currentIndex;
let travelDirection = 1;
let toastTimeout = 0;
const nearbyImages = new Map();
let nearbyTimer = 0;

// WebP display sizes come from image-variants.js; without it, the PNG is used.
function setPortrait(image, character, options) {
  if (typeof applyPortrait === "function") return applyPortrait(image, character, options);
  if (image.getAttribute("src") !== character.image) image.src = character.image;
  return image;
}

async function decodePortrait(image, character) {
  try {
    await image.decode();
  } catch (error) {
    // A missing or unsupported WebP size retries the original PNG once.
    if (!image.hasAttribute("srcset")) throw error;
    image.removeAttribute("srcset");
    image.src = character.image;
    await image.decode();
  }
}

function displayedSource(image) {
  return image?.currentSrc || image?.src || "";
}

function prepareNearbyImage(index) {
  if (nearbyImages.has(index)) return nearbyImages.get(index);

  const character = characters[index];
  const image = new Image();
  image.fetchPriority = "low";
  setPortrait(image, character, { fallback: false });
  const prepared = { image, decoded: decodePortrait(image, character) };
  nearbyImages.set(index, prepared);
  prepared.decoded.catch(() => {
    if (nearbyImages.get(index) === prepared) nearbyImages.delete(index);
  });
  return prepared;
}

function queueNearbyImages(index) {
  window.clearTimeout(nearbyTimer);
  if (navigator.connection?.saveData) return;

  nearbyTimer = window.setTimeout(async () => {
    if (index !== currentIndex || document.hidden) return;
    const next = (index + 1) % characters.length;
    const previous = (index - 1 + characters.length) % characters.length;
    // Fetch the neighbor in the direction of travel first.
    const wanted = travelDirection < 0 ? [previous, next] : [next, previous];
    if (randomUsed) wanted.push(peekRandomIndex());
    for (const key of nearbyImages.keys()) {
      if (!wanted.includes(key)) nearbyImages.delete(key);
    }
    for (const neighbor of wanted) {
      if (index !== currentIndex) return;
      try {
        await prepareNearbyImage(neighbor).decoded;
      } catch {
        // Navigation will report an image failure if this image is selected.
      }
    }
  }, 0);
}

function cacheViewedImage(url) {
  if (!url || !("serviceWorker" in navigator) || navigator.serviceWorker.controller) return;
  navigator.serviceWorker.ready.then((registration) => {
    registration.active?.postMessage({ type: "CACHE_VIEWED_IMAGE", url });
  }).catch(() => {});
}

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/service-worker.js", { updateViaCache: "none" }).catch(() => {});
  }, { once: true });
}

function updateCuratorMeta(index) {
  const character = characters[index];
  const digits = String(characters.length).length;
  catalogueNumber.textContent = `№ ${String(index + 1).padStart(digits, "0")} / ${String(characters.length).padStart(digits, "0")}`;
  shareButton.setAttribute("aria-label", `Share ${character.name}`);
  copyImageButton?.setAttribute("aria-label", `Copy image of ${character.name}`);

  const writeReviewBtn = document.querySelector("#write-review-btn");
  if (writeReviewBtn) {
    writeReviewBtn.setAttribute("aria-label", `Write a review for ${character.name}`);
  }
}

function showToast(message) {
  window.clearTimeout(toastTimeout);
  toast.textContent = message;
  toast.classList.add("is-visible");
  toastTimeout = window.setTimeout(() => {
    toast.classList.remove("is-visible");
    window.setTimeout(() => {
      if (!toast.classList.contains("is-visible")) toast.textContent = "";
    }, 200);
  }, 2200);
}

async function shareCurrentCharacter() {
  const character = characters[currentIndex];
  const url = `${SITE_URL}${getCharacterPath(currentIndex)}`;
  if (navigator.share) {
    try {
      await navigator.share({ title: `${character.name} — Webendra`, url });
      return;
    } catch (error) {
      if (error.name === "AbortError") return;
      // Browsers can expose share while refusing a particular request.
    }
  }
  try {
    if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
    await navigator.clipboard.writeText(url);
    showToast("Link copied.");
  } catch {
    showToast("Link could not be copied.");
  }
}

shareButton.addEventListener("click", shareCurrentCharacter);

// The original PNG is what gets copied; offline, the displayed portrait is redrawn as PNG.
async function currentPngBlob(character) {
  let blob = null;
  try {
    const response = await fetch(character.image);
    if (response.ok) blob = await response.blob();
  } catch {
    // Fall through to the portrait already on screen.
  }
  if (!blob) {
    const image = document.querySelector("#character-image");
    if (!image?.naturalWidth) throw new Error("Image unavailable");
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    canvas.getContext("2d").drawImage(image, 0, 0);
    blob = await new Promise((resolve, reject) => {
      canvas.toBlob((value) => (value ? resolve(value) : reject(new Error("Encoding failed"))), "image/png");
    });
  }
  return blob.type === "image/png" ? blob : new Blob([blob], { type: "image/png" });
}

async function copyCurrentImage() {
  const character = characters[currentIndex];
  if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined") {
    showToast("Image could not be copied.");
    return;
  }
  const pending = currentPngBlob(character);
  pending.catch(() => {});
  try {
    // Safari keeps the click's clipboard permission only for a blob handed over immediately.
    await navigator.clipboard.write([new ClipboardItem({ "image/png": pending })]);
  } catch {
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": await pending })]);
    } catch {
      showToast("Image could not be copied.");
      return;
    }
  }
  showToast("Image copied");
}

copyImageButton?.addEventListener("click", copyCurrentImage);

function getSlug(character) {
  return character.name.toLowerCase();
}

function getCharacterPath(index) {
  return `/character/${getSlug(characters[index])}`;
}

function getIndexFromPath() {
  const match = window.location.pathname.match(/^\/character\/([^/]+)\/?$/);

  if (!match) {
    return 0;
  }

  const index = characters.findIndex((character) => getSlug(character) === match[1].toLowerCase());
  return index === -1 ? 0 : index;
}

function setMeta(selector, value) {
  const element = document.querySelector(selector);

  if (element) {
    element.content = value;
  }
}

function updateSeo(index, path = getCharacterPath(index)) {
  const character = characters[index];
  const url = `${SITE_URL}${path}`;
  const isHome = path === "/";
  const imageUrl = isHome
    ? `${SITE_URL}/assets/webendra-share.png`
    : `${SITE_URL}/assets/share/${character.name.toLowerCase()}.png`;
  const imageAlt = isHome
    ? "Webendra, written in wobbly black hand lettering on white"
    : `${character.name} on a Webendra share card`;
  const title = isHome
    ? "Webendra"
    : `${character.name} — Webendra`;
  const description = isHome
    ? "A small collection of things with -endra at the end."
    : `${character.name} — A small collection of things with -endra at the end.`;

  document.title = title;
  document.querySelector('link[rel="canonical"]').href = url;
  setMeta('meta[name="description"]', description);
  setMeta('meta[property="og:title"]', title);
  setMeta('meta[property="og:description"]', description);
  setMeta('meta[property="og:url"]', url);
  setMeta('meta[property="og:image"]', imageUrl);
  setMeta('meta[property="og:image:alt"]', imageAlt);
  setMeta('meta[name="twitter:title"]', title);
  setMeta('meta[name="twitter:description"]', description);
  setMeta('meta[name="twitter:image"]', imageUrl);
  setMeta('meta[name="twitter:image:alt"]', imageAlt);

  structuredData.textContent = isHome
    ? collectionStructuredData
    : JSON.stringify({
        "@context": "https://schema.org",
        "@type": "ImageObject",
        name: character.name,
        description,
        url,
        contentUrl: `${SITE_URL}${character.image}`,
        thumbnailUrl: imageUrl,
        caption: character.alt,
        author: {
          "@type": "Person",
          name: "Aalish Man Singh",
          url: "https://github.com/AalishMS",
        },
        isPartOf: {
          "@type": "CollectionPage",
          name: "Webendra",
          url: `${SITE_URL}/`,
        },
      });
}

function renderInitialCharacter() {
  const character = characters[currentIndex];
  const image = document.querySelector("#character-image");
  const heading = document.querySelector("#character-name .character-name");
  const expectedPath = currentIndex === 0 && window.location.pathname === "/"
    ? "/" : getCharacterPath(currentIndex);

  image.alt = character.alt;
  setPortrait(image, character);
  const onReady = () => {
    cacheViewedImage(displayedSource(image));
    queueNearbyImages(currentIndex);
  };
  if (image.complete && image.naturalWidth > 0) {
    onReady();
  } else {
    image.addEventListener("load", onReady, { once: true });
  }
  heading.textContent = character.displayName ?? character.name;
  updateCuratorMeta(currentIndex);
  updateSeo(currentIndex, expectedPath);

  if (window.location.pathname !== expectedPath) {
    window.history.replaceState({ character: getSlug(character) }, "", expectedPath);
  }
}

renderInitialCharacter();

let transitionId = 0;

function clearPreviousTransition(container, selector, incomingClass) {
  const layers = [...container.querySelectorAll(selector)];
  const visibleLayer = layers.at(-1);
  const visibleStyle = window.getComputedStyle(visibleLayer);
  const opacity = visibleStyle.opacity;
  const transform = visibleStyle.transform;

  layers.forEach((layer) => {
    layer.getAnimations().forEach((animation) => animation.cancel());

    if (layer !== visibleLayer) {
      layer.remove();
    }
  });

  visibleLayer.classList.remove(incomingClass);
  visibleLayer.removeAttribute("aria-hidden");
  visibleLayer.style.opacity = opacity;
  visibleLayer.style.transform = transform;

  return visibleLayer;
}

// The settled portrait and name, which a touch drag moves with the finger.
function dragLayers() {
  return [imageFrame.querySelector("#character-image"), name.querySelector(".character-name:last-child")]
    .filter(Boolean);
}

function settleDrag() {
  for (const layer of dragLayers()) {
    if (!layer.style.transform && !layer.style.opacity) continue;
    const from = { transform: layer.style.transform || "none", opacity: layer.style.opacity || "1" };
    layer.style.removeProperty("transform");
    layer.style.removeProperty("opacity");
    if (!reduceMotion.matches) {
      layer.animate([from, { transform: "none", opacity: 1 }], {
        duration: 280, easing: "cubic-bezier(0.16, 1, 0.3, 1)",
      });
    }
  }
}

async function showCharacter(index, { updateHistory = true, gesture = false } = {}) {
  const nextIndex = (index + characters.length) % characters.length;
  if (nextIndex === currentIndex) return;

  const character = characters[nextIndex];
  const direction = nextIndex === (currentIndex - 1 + characters.length) % characters.length ? -1 : 1;
  const thisTransition = ++transitionId;
  travelDirection = direction;
  currentIndex = nextIndex;
  updateCuratorMeta(nextIndex);
  updateSeo(nextIndex, !updateHistory && window.location.pathname === "/" ? "/" : getCharacterPath(nextIndex));
  const prepared = nearbyImages.get(nextIndex);
  nearbyImages.delete(nextIndex);
  const nextImage = prepared?.image ?? new Image();
  if (!prepared) {
    nextImage.fetchPriority = "high";
    setPortrait(nextImage, character, { fallback: false });
  }
  nextImage.alt = character.alt;
  nextImage.className = "character-image character-image--incoming";

  // Dim the current portrait only when the next one is genuinely slow.
  const waitTimer = window.setTimeout(() => {
    if (thisTransition === transitionId) imageFrame.classList.add("is-waiting");
  }, 180);
  try {
    await (prepared?.decoded ?? decodePortrait(nextImage, character));
  } catch {
    if (!nextImage.naturalWidth) {
      window.clearTimeout(waitTimer);
      if (thisTransition === transitionId) {
        imageFrame.classList.remove("is-waiting");
        settleDrag();
        currentIndex = displayedIndex;
        updateCuratorMeta(currentIndex);
        const previousPath = window.location.pathname === "/" ? "/" : getCharacterPath(currentIndex);
        updateSeo(currentIndex, previousPath);
        window.history.replaceState(
          { character: getSlug(characters[currentIndex]) }, "", previousPath,
        );
        showToast("Character image unavailable.");
      }
      return;
    }
  }
  window.clearTimeout(waitTimer);

  if (thisTransition !== transitionId) return;
  cacheViewedImage(displayedSource(nextImage));

  const currentFrameHeight = imageFrame.getBoundingClientRect().height;
  imageFrame.getAnimations().forEach((animation) => animation.cancel());
  imageFrame.style.height = `${currentFrameHeight}px`;

  const path = getCharacterPath(nextIndex);
  if (updateHistory && window.location.pathname !== path) {
    window.history.pushState({ character: getSlug(character) }, "", path);
  }
  const previousImage = clearPreviousTransition(
    imageFrame,
    "img",
    "character-image--incoming",
  );
  imageFrame.classList.remove("is-waiting");

  previousImage.removeAttribute("id");
  previousImage.setAttribute("aria-hidden", "true");
  nextImage.id = "character-image";
  imageFrame.append(nextImage);
  displayedIndex = nextIndex;
  queueNearbyImages(nextIndex);

  const maxImageHeight = Number.parseFloat(window.getComputedStyle(nextImage).maxHeight);
  const targetFrameHeight = Math.min(
    imageFrame.clientWidth * (nextImage.naturalHeight / nextImage.naturalWidth),
    Number.isFinite(maxImageHeight) ? maxImageHeight : Number.POSITIVE_INFINITY,
  );

  const previousName = clearPreviousTransition(
    name,
    ".character-name",
    "character-name--incoming",
  );
  const nextName = previousName.cloneNode(false);
  nextName.className = "character-name character-name--incoming";
  nextName.removeAttribute("style");
  nextName.textContent = character.displayName ?? character.name;
  previousName.setAttribute("aria-hidden", "true");
  name.append(nextName);

  window.dispatchEvent(new CustomEvent("webendra:characterchange", {
    detail: { slug: getSlug(character), name: character.name },
  }));

  if (reduceMotion.matches) {
    previousImage.remove();
    nextImage.classList.remove("character-image--incoming");
    nextImage.removeAttribute("style");
    imageFrame.style.removeProperty("height");
    previousName.remove();
    nextName.classList.remove("character-name--incoming");
    nextName.removeAttribute("style");
    return;
  }

  const duration = 600;
  const easing = "cubic-bezier(0.16, 1, 0.3, 1)";
  // A swipe carries the outgoing portrait on in the finger's direction.
  const exitShift = gesture ? 72 : 5;
  const entryShift = gesture ? 36 : 8;

  const frameAnimation = imageFrame.animate(
    [
      { height: `${currentFrameHeight}px` },
      { height: `${targetFrameHeight}px` },
    ],
    { duration, easing, fill: "forwards" },
  );

  const outgoingAnimation = previousImage.animate(
    [
      { opacity: previousImage.style.opacity || 1, transform: previousImage.style.transform || "none" },
      { opacity: 0, transform: `translateX(${direction * -exitShift}px) scale(0.992)` },
    ],
    { duration, easing, fill: "forwards" },
  );

  const incomingAnimation = nextImage.animate(
    [
      { opacity: 0, transform: `translateX(${direction * entryShift}px) scale(1.012)` },
      { opacity: 1, transform: "translateX(0) scale(1)" },
    ],
    { duration, easing, fill: "forwards" },
  );

  const outgoingNameAnimation = previousName.animate(
    [
      { opacity: previousName.style.opacity || 1, transform: previousName.style.transform || "none" },
      { opacity: 0, transform: `translateX(${direction * -exitShift}px) scale(0.992)` },
    ],
    { duration, easing, fill: "forwards" },
  );

  const incomingNameAnimation = nextName.animate(
    [
      { opacity: 0, transform: `translateX(${direction * entryShift}px) scale(1.012)` },
      { opacity: 1, transform: "translateX(0) scale(1)" },
    ],
    { duration, easing, fill: "forwards" },
  );

  await incomingAnimation.finished.catch(() => {});

  if (thisTransition === transitionId) {
    outgoingAnimation.cancel();
    outgoingNameAnimation.cancel();
    incomingNameAnimation.cancel();
    frameAnimation.cancel();
    previousImage.remove();
    previousName.remove();
    nextImage.getAnimations().forEach((animation) => animation.cancel());
    nextName.getAnimations().forEach((animation) => animation.cancel());
    nextImage.classList.remove("character-image--incoming");
    nextName.classList.remove("character-name--incoming");
    nextImage.removeAttribute("style");
    nextName.removeAttribute("style");
    imageFrame.style.removeProperty("height");
  }
}

previousButton.addEventListener("click", () => showCharacter(currentIndex - 1));
nextButton.addEventListener("click", () => showCharacter(currentIndex + 1));

// --- Randomendra: a shuffled bag, so every Endra appears before any repeats ---

let randomBag = [];
let randomUsed = false;

function peekRandomIndex() {
  randomBag = randomBag.filter((index) => index !== currentIndex);
  if (!randomBag.length) {
    randomBag = characters.map((_, index) => index).filter((index) => index !== currentIndex);
    for (let i = randomBag.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [randomBag[i], randomBag[j]] = [randomBag[j], randomBag[i]];
    }
  }
  return randomBag.at(-1);
}

function showRandomCharacter() {
  if (characters.length < 2) return;
  const index = peekRandomIndex();
  randomBag.pop();
  randomUsed = true;
  showCharacter(index);
}

randomButton?.addEventListener("click", showRandomCharacter);

// --- Touch: the portrait follows a horizontal swipe ---

let touchStart = null;
imageFrame.addEventListener("pointerdown", (event) => {
  if (event.pointerType !== "touch" || !event.isPrimary) return;
  touchStart = {
    id: event.pointerId,
    x: event.clientX,
    y: event.clientY,
    // Follow the finger only when no transition is mid-flight.
    follow: !reduceMotion.matches && imageFrame.querySelectorAll("img").length === 1,
    dragging: false,
  };
  imageFrame.setPointerCapture(event.pointerId);
});

imageFrame.addEventListener("pointermove", (event) => {
  if (!touchStart || event.pointerId !== touchStart.id || !touchStart.follow) return;
  const deltaX = event.clientX - touchStart.x;
  const deltaY = event.clientY - touchStart.y;
  if (!touchStart.dragging) {
    if (Math.abs(deltaX) < 8 || Math.abs(deltaX) < Math.abs(deltaY) * 1.3) return;
    touchStart.dragging = true;
  }
  const offset = deltaX * 0.45;
  const opacity = 1 - Math.min(Math.abs(deltaX) / 700, 0.3);
  for (const layer of dragLayers()) {
    layer.style.transform = `translateX(${offset}px)`;
    layer.style.opacity = String(opacity);
  }
});

imageFrame.addEventListener("pointerup", (event) => {
  if (!touchStart || event.pointerId !== touchStart.id) return;
  const deltaX = event.clientX - touchStart.x;
  const deltaY = event.clientY - touchStart.y;
  const wasDragging = touchStart.dragging;
  touchStart = null;
  if (Math.abs(deltaX) < 50 || Math.abs(deltaX) < Math.abs(deltaY) * 1.3) {
    if (wasDragging) settleDrag();
    return;
  }
  showCharacter(currentIndex + (deltaX < 0 ? 1 : -1), { gesture: wasDragging });
});

imageFrame.addEventListener("pointercancel", () => {
  if (touchStart?.dragging) settleDrag();
  touchStart = null;
});

window.addEventListener("popstate", () => {
  const index = getIndexFromPath();

  if (index !== currentIndex) {
    showCharacter(index, { updateHistory: false });
  } else {
    updateSeo(index, window.location.pathname === "/" ? "/" : getCharacterPath(index));
  }
});

// --- Indexendra: every Endra at a glance ---

let indexBuilt = false;

function buildIndex() {
  if (indexBuilt || !indexGrid) return;
  indexBuilt = true;
  const digits = String(characters.length).length;
  const fragment = document.createDocumentFragment();
  characters.forEach((character, index) => {
    const item = document.createElement("li");
    const link = document.createElement("a");
    link.className = "index-item";
    link.href = getCharacterPath(index);
    link.dataset.index = String(index);
    const thumb = document.createElement("span");
    thumb.className = "index-thumb";
    const image = document.createElement("img");
    image.alt = "";
    image.loading = "lazy";
    image.decoding = "async";
    setPortrait(image, character, { sizes: "(max-width: 42rem) 30vw, 10rem" });
    thumb.append(image);
    const label = document.createElement("span");
    label.className = "index-name";
    label.textContent = character.displayName ?? character.name;
    const number = document.createElement("span");
    number.className = "index-number";
    number.textContent = `№ ${String(index + 1).padStart(digits, "0")}`;
    link.append(thumb, label, number);
    item.append(link);
    fragment.append(item);
  });
  indexGrid.append(fragment);
}

function openIndex() {
  if (!indexDialog || indexDialog.open) return;
  buildIndex();
  let current = null;
  for (const link of indexGrid.querySelectorAll(".index-item")) {
    if (Number(link.dataset.index) === currentIndex) {
      link.setAttribute("aria-current", "true");
      current = link;
    } else {
      link.removeAttribute("aria-current");
    }
  }
  indexDialog.showModal();
  if (current) {
    current.focus({ preventScroll: true });
    current.scrollIntoView({ block: "center" });
  }
}

if (indexDialog && indexGrid) {
  indexButton?.addEventListener("click", openIndex);
  indexCloseButton?.addEventListener("click", () => indexDialog.close());

  indexGrid.addEventListener("click", (event) => {
    const link = event.target.closest(".index-item");
    // Modified clicks keep their usual meaning, such as opening a new tab.
    if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    indexDialog.close();
    showCharacter(Number(link.dataset.index));
  });

  indexGrid.addEventListener("keydown", (event) => {
    const link = event.target.closest(".index-item");
    if (!link) return;
    const links = [...indexGrid.querySelectorAll(".index-item")];
    const position = links.indexOf(link);
    const columns = window.getComputedStyle(indexGrid).gridTemplateColumns.split(" ").length || 1;
    const moves = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns };
    let target;
    if (event.key in moves) target = links[position + moves[event.key]];
    else if (event.key === "Home") target = links[0];
    else if (event.key === "End") target = links.at(-1);
    else return;
    event.preventDefault();
    target?.focus();
  });

  // A click on the backdrop closes the index.
  indexDialog.addEventListener("click", (event) => {
    if (event.target !== indexDialog) return;
    const rect = indexDialog.getBoundingClientRect();
    const inside = event.clientX >= rect.left && event.clientX <= rect.right &&
      event.clientY >= rect.top && event.clientY <= rect.bottom;
    if (!inside) indexDialog.close();
  });
}

const curatorBtn = document.querySelector("#curator-colophon-btn");
const curatorDialog = document.querySelector("#curator-dialog");
const curatorCloseBtn = document.querySelector("#curator-dialog-close");

if (curatorBtn && curatorDialog) {
  function openCuratorDialog() {
    curatorDialog.hidden = false;
    curatorBtn.setAttribute("aria-expanded", "true");
    curatorCloseBtn?.focus({ preventScroll: true });
  }

  function closeCuratorDialog() {
    const focusWasInside = curatorDialog.contains(document.activeElement);
    curatorDialog.hidden = true;
    if (focusWasInside) curatorBtn.focus({ preventScroll: true });
    curatorBtn.setAttribute("aria-expanded", "false");
  }

  curatorBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    if (curatorDialog.hidden) {
      openCuratorDialog();
    } else {
      closeCuratorDialog();
    }
  });

  curatorCloseBtn?.addEventListener("click", (event) => {
    event.stopPropagation();
    closeCuratorDialog();
    curatorBtn.focus();
  });

  const devendraLink = document.querySelector("#curator-devendra-link");
  devendraLink?.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    closeCuratorDialog();
    const devendraIndex = characters.findIndex(
      (item) => item.name.toLowerCase() === "devendra"
    );
    if (devendraIndex !== -1) {
      showCharacter(devendraIndex);
      showToast("Visiting Devendra.");
    }
  });

  const saveQrBtn = document.querySelector("#curator-save-qr-btn");
  saveQrBtn?.addEventListener("click", async (event) => {
    event.stopPropagation();
    if (navigator.share && navigator.canShare) {
      try {
        const response = await fetch("/assets/esewa-qr.png");
        const blob = await response.blob();
        const file = new File([blob], "webendra-esewa-qr.png", { type: "image/png" });
        if (navigator.canShare({ files: [file] })) {
          event.preventDefault();
          await navigator.share({
            files: [file],
            title: "Webendra eSewa QR",
          });
          showToast("QR code saved.");
          return;
        }
      } catch (err) {
        if (err.name === "AbortError") {
          event.preventDefault();
          return;
        }
      }
    }
    showToast("QR code saved.");
  });

  curatorDialog.addEventListener("click", (event) => {
    event.stopPropagation();
  });

  document.addEventListener("click", (event) => {
    if (!curatorDialog.hidden && !curatorDialog.contains(event.target) && event.target !== curatorBtn) {
      closeCuratorDialog();
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !curatorDialog.hidden) {
      closeCuratorDialog();
      curatorBtn.focus();
    }
  });
}

document.addEventListener("keydown", (event) => {
  if (curatorDialog && !curatorDialog.hidden) return;
  if (document.querySelector("dialog[open]")) return;
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey ||
      event.target.matches("input, textarea, select, [contenteditable=true]")) return;
  const shortcuts = {
    ArrowLeft: () => showCharacter(currentIndex - 1),
    ArrowRight: () => showCharacter(currentIndex + 1),
    Home: () => showCharacter(0),
    End: () => showCharacter(characters.length - 1),
  };
  const letters = {
    KeyC: shareCurrentCharacter,
    KeyR: showRandomCharacter,
    KeyG: openIndex,
  };
  const action = shortcuts[event.key] ?? (event.shiftKey ? null : letters[event.code]);
  if (!action) return;
  event.preventDefault();
  action();
});

const kfcBtn = document.querySelector("#kfc-btn");
const kfcClearBtn = document.querySelector("#kfc-clear-btn");

// Short-lived streaks and stars follow movement, never intercepting input.
function leaveKfcTrail(fromX, fromY, toX, toY) {
  if (reduceMotion.matches) return;
  const distance = Math.hypot(toX - fromX, toY - fromY);
  if (distance < 2) return;
  const angle = Math.atan2(toY - fromY, toX - fromX);
  const count = Math.min(8, Math.ceil(distance / 12));
  for (let i = 1; i <= count; i++) {
    const spark = document.createElement("span");
    spark.className = "kfc-spark";
    spark.setAttribute("aria-hidden", "true");
    spark.style.left = `${fromX + (toX - fromX) * i / count}px`;
    spark.style.top = `${fromY + (toY - fromY) * i / count}px`;
    spark.style.marginLeft = `${(Math.random() - 0.5) * 28}px`;
    spark.style.marginTop = `${(Math.random() - 0.5) * 28}px`;
    spark.style.setProperty("--scatter-x", `${(Math.random() - 0.5) * 28}px`);
    spark.style.setProperty("--scatter-y", `${(Math.random() - 0.5) * 28}px`);
    spark.style.setProperty("--size", `${4 + Math.random() * 6}px`);
    spark.style.setProperty("--angle", `${angle}rad`);
    spark.style.setProperty("--tail", `${Math.min(28, 7 + 1.25 * distance / count)}px`);
    spark.style.setProperty("--color", ["#d99a16", "#f5bf42", "#ffe49a"][i % 3]);
    // Bound the particle count even during rapid multi-touch dragging.
    if (document.querySelectorAll(".kfc-spark").length >= 160) {
      document.querySelector(".kfc-spark").remove();
    }
    document.body.append(spark);
    spark.addEventListener("animationend", () => spark.remove(), { once: true });
    window.setTimeout(() => spark.remove(), 750);
  }
}

function positionKfc(kfc, x, y, trail = false) {
  const oldX = parseFloat(kfc.style.left) || 0;
  const oldY = parseFloat(kfc.style.top) || 0;
  const nextX = Math.max(4, Math.min(window.innerWidth - 104, x));
  const nextY = Math.max(4, Math.min(window.innerHeight - 104, y));
  kfc.style.left = `${nextX}px`;
  kfc.style.top = `${nextY}px`;
  if (trail) leaveKfcTrail(oldX + 50, oldY + 50, nextX + 50, nextY + 50);
}

// Velocities use pixels per second so the drift feels the same at any refresh rate.
const kfcBodies = new Map();
let kfcFrame = 0;
let kfcLastTime = 0;

function wakeKfcMotion() {
  if (kfcFrame || reduceMotion.matches || document.hidden) return;
  kfcLastTime = performance.now();
  kfcFrame = requestAnimationFrame(tickKfcMotion);
}

function tickKfcMotion(time) {
  kfcFrame = 0;
  const dt = Math.min((time - kfcLastTime) / 1000, 0.032);
  kfcLastTime = time;
  let moving = false;
  for (const [kfc, body] of kfcBodies) {
    if (body.dragging) {
      moving = true;
      // A held chicken has a soft personal-space radius.
      const x = parseFloat(kfc.style.left);
      const y = parseFloat(kfc.style.top);
      for (const [other, neighbor] of kfcBodies) {
        if (other === kfc || neighbor.dragging) continue;
        const dx = parseFloat(other.style.left) - x;
        const dy = parseFloat(other.style.top) - y;
        const distance = Math.hypot(dx, dy);
        if (distance >= 135) continue;
        const nx = distance > 0.1 ? dx / distance : 1;
        const ny = distance > 0.1 ? dy / distance : 0;
        const force = (1 - distance / 135) * 2200 * dt;
        neighbor.vx += nx * force;
        neighbor.vy += ny * force;
      }
    }
  }
  for (const [kfc, body] of kfcBodies) {
    if (body.dragging) continue;
    const speed = Math.hypot(body.vx, body.vy);
    if (speed < 5) { body.vx = body.vy = 0; continue; }
    moving = true;
    const x = parseFloat(kfc.style.left) + body.vx * dt;
    const y = parseFloat(kfc.style.top) + body.vy * dt;
    positionKfc(kfc, x, y, true);
    // Gentle edge rebounds keep every chicken reachable.
    if (x < 4 || x > innerWidth - 104) body.vx *= -0.35;
    if (y < 4 || y > innerHeight - 104) body.vy *= -0.35;
    const friction = Math.exp(-3.2 * dt);
    body.vx *= friction;
    body.vy *= friction;
  }
  if (moving && !reduceMotion.matches) kfcFrame = requestAnimationFrame(tickKfcMotion);
}

function stopKfcMotion() {
  cancelAnimationFrame(kfcFrame);
  kfcFrame = 0;
  for (const body of kfcBodies.values()) body.vx = body.vy = 0;
}
reduceMotion.addEventListener("change", () => {
  if (reduceMotion.matches) stopKfcMotion();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) stopKfcMotion();
  else wakeKfcMotion();
});

if (kfcBtn && kfcClearBtn) {
  kfcBtn.addEventListener("click", () => {
    const kfc = document.createElement("button");
    kfc.type = "button";
    kfc.className = "spawned-kfc";
    kfc.setAttribute("aria-label", "KFC drumstick. Drag or use arrow keys to move.");
    const chicken = document.createElement("img");
    chicken.src = "/assets/kfc.png";
    chicken.alt = "";
    chicken.draggable = false;
    kfc.append(chicken);
    kfc.style.setProperty("--wiggle-duration", `${1.8 + Math.random()}s`);
    kfc.style.setProperty("--wiggle-delay", `${-Math.random() * 3}s`);
    positionKfc(kfc, Math.random() * (innerWidth - 100), Math.random() * (innerHeight - 100));
    const body = { vx: 0, vy: 0, dragging: false };
    kfcBodies.set(kfc, body);
    let drag = null;
    kfc.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || drag) return;
      drag = { id: event.pointerId, x: event.clientX - parseFloat(kfc.style.left), y: event.clientY - parseFloat(kfc.style.top) };
      body.vx = body.vy = 0;
      body.dragging = true;
      drag.time = performance.now();
      wakeKfcMotion();
      kfc.setPointerCapture(event.pointerId);
      kfc.classList.add("is-dragging");
      kfc.focus({ preventScroll: true });
      event.preventDefault();
    });
    kfc.addEventListener("pointermove", (event) => {
      if (!drag || drag.id !== event.pointerId) return;
      const oldX = parseFloat(kfc.style.left);
      const oldY = parseFloat(kfc.style.top);
      positionKfc(kfc, event.clientX - drag.x, event.clientY - drag.y, true);
      const now = performance.now();
      const dt = Math.max((now - drag.time) / 1000, 0.008);
      body.vx = Math.max(-1000, Math.min(1000, (parseFloat(kfc.style.left) - oldX) / dt));
      body.vy = Math.max(-1000, Math.min(1000, (parseFloat(kfc.style.top) - oldY) / dt));
      drag.time = now;
    });
    const endDrag = (event) => {
      if (!drag || drag.id !== event.pointerId) return;
      // Pausing before release or cancelling a gesture should not fling it.
      if (event.type !== "pointerup" || performance.now() - drag.time > 100 || reduceMotion.matches) {
        body.vx = body.vy = 0;
      }
      body.dragging = false;
      drag = null;
      wakeKfcMotion();
      kfc.classList.remove("is-dragging");
      if (kfc.hasPointerCapture(event.pointerId)) kfc.releasePointerCapture(event.pointerId);
    };
    ["pointerup", "pointercancel", "lostpointercapture"].forEach(type => kfc.addEventListener(type, endDrag));
    kfc.addEventListener("keydown", (event) => {
      const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      const direction = directions[event.key];
      if (!direction) return;
      event.preventDefault();
      event.stopPropagation();
      body.vx = body.vy = 0;
      const step = event.shiftKey ? 30 : 10;
      positionKfc(kfc, parseFloat(kfc.style.left) + direction[0] * step, parseFloat(kfc.style.top) + direction[1] * step, true);
    });
    document.body.append(kfc);
    kfcClearBtn.disabled = false;
  });

  kfcClearBtn.addEventListener("click", () => {
    stopKfcMotion();
    kfcBodies.clear();
    document.querySelectorAll(".spawned-kfc, .kfc-spark").forEach(el => el.remove());
    kfcClearBtn.disabled = true;
  });
  window.addEventListener("resize", () => {
    document.querySelectorAll(".spawned-kfc").forEach(kfc => positionKfc(kfc, parseFloat(kfc.style.left), parseFloat(kfc.style.top)));
  });
}
