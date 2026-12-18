(() => {
    const images = document.querySelectorAll("[data-recipe-commons-photo]");
    const token = document.querySelector('meta[name="_csrf"]')?.content;
    const header = document.querySelector('meta[name="_csrf_header"]')?.content;
    if (!images.length || !token || !header) return;

    const requests = new Map();
    async function loadPhoto(name) {
        try {
            const response = await fetch("/api/recipes/commons-photo", {
                method: "POST",
                headers: { "Content-Type": "application/json", [header]: token },
                body: JSON.stringify({ name, discover: false })
            });
            if (response.status === 204) return { message: window.SmartNFPhotoStatus(response) };
            if (response.ok && !response.redirected) return { photo: await response.json() };
            return { message: "참고 사진 조회 실패" };
        } catch {
            return { message: "참고 사진 조회 실패" };
        }
    }

    async function showPhoto(image) {
        const name = image.dataset.dishName;
        const status = image.closest(".recipe-saved").querySelector("[data-recipe-photo-status]");
        const show = text => { status.textContent = text; status.hidden = false; };
        const local = window.SmartNFRecipePhoto.bundledUrl(name);
        if (local) {
            image.addEventListener("load", () => { image.hidden = false; }, { once: true });
            image.addEventListener("error", () => show("참고 사진 로드 실패"), { once: true });
            image.src = local;
            return;
        }

        const key = window.SmartNFRecipePhoto.key(name);
        if (!requests.has(key)) requests.set(key, loadPhoto(name));
        const { photo, message } = await requests.get(key);
        if (!photo) { show(message); return; }

        const credit = image.closest(".recipe-saved").querySelector("[data-recipe-photo-credit]");
        const source = credit.querySelector("[data-recipe-photo-source]");
        source.href = photo.source;
        source.textContent = `${photo.title || name} · ${photo.author} · ${photo.provider || "Wikimedia Commons"}`;
        const license = credit.querySelector("[data-recipe-photo-license]");
        license.href = photo.licenseUrl;
        license.textContent = photo.license;
        image.addEventListener("load", () => {
            image.hidden = false;
            credit.hidden = false;
        }, { once: true });
        image.addEventListener("error", () => show("참고 사진 로드 실패"), { once: true });
        image.src = photo.image;
    }

    if (!("IntersectionObserver" in window)) {
        images.forEach(showPhoto);
        return;
    }
    const observer = new IntersectionObserver(entries => {
        for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            observer.unobserve(entry.target);
            showPhoto(entry.target.querySelector("[data-recipe-commons-photo]"));
        }
    }, { rootMargin: "200px" });
    images.forEach(image => observer.observe(image.closest(".recipe-saved")));
})();
