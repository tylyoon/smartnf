(() => {
    const recipePhotos = [
        { name: /^(?:돼지고기)?김치찌[개게]$/, file: "kimchi-jjigae.png" },
        { name: /^(?:(?:노릇노릇한|노릇하게구운|바삭한|집에서굽는|돼지고기|돼지|팬에굽는|팬으로굽는|기본|통|대패))*삼겹살(?:팬)?(?:구이)?(?:\(팬구이\))?$/, file: "samgyeopsal-gui.png" }
    ];

    const key = name => name.normalize("NFKC").replace(/\s+/g, "").replace(/[.!。]+$/, "");
    window.SmartNFRecipePhoto = {
        key,
        bundledUrl(name) {
            const photo = recipePhotos.find(item => item.name.test(key(name)));
            return photo ? `/images/recipes/${photo.file}` : null;
        }
    };
})();
