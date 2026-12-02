import { getCurrentUser, refreshCurrentUser } from "../users/userSession.js";
import { Shop } from "./shop.js";
import { SHOP_ITEMS } from "./shopItems.js";
import { buyItem } from "../users/playerData.js";
import { renderStage } from "../customize/avatar/stage.js";


const shop = new Shop(SHOP_ITEMS);

const shopSection = document.getElementById("shop");

const shelfTypes = [
    { category: "avatar", slot: "hat", label: "Hats" },
    { category: "avatar", slot: "armor", label: "Armor" },
    { category: "avatar", slot: "equipment", label: "Equipment" },
    { category: "room", slot: "wallpaper", label: "Wallpaper" },
    { category: "room", slot: "dresser", label: "Dressers" },
    { category: "room", slot: "decoration", label: "Decorations" },
];

const shelfObserver = new ResizeObserver((entries) => {
    for (const { target: track } of entries) {
        const arrow = track.nextElementSibling;
        arrow.hidden = track.scrollWidth <= track.clientWidth + 1;
    }
});

function renderCard(item, user) {
    const owned = shop.owns(user, item.id);
    const canAfford = user.balance >= item.price;
    const label = owned ? "Owned" : canAfford ? "Buy" : "Too expensive";

    return `
        <article class="shop-card">
            <button type="button" class="shop-display"
                    aria-label="Preview ${item.name}">
                <span class="shop-card-image"
                      data-preview-category="${item.category}"
                      data-preview-item="${item.id}"
                      aria-hidden="true"></span>
            </button>
            <h4>${item.name}</h4>
            <p>${item.price} points</p>
            <button type="button" class="shop-button" data-item-id="${item.id}"
                    ${owned || !canAfford ? "disabled" : ""}>
                ${label}
            </button>
        </article>`;
}

function renderShelf({ category, slot, label }, user) {
    const items = shop.items.filter(
    (item) =>
        item.category === category &&
        item.slot === slot &&
        !shop.owns(user, item.id)
    );
    if (!items.length) return "";

    const trackId = `shop-shelf-${category}-${slot}`;

    return `
        <section class="shop-shelf" aria-labelledby="${trackId}-title">
            <h3 id="${trackId}-title" class="visually-hidden">${label}</h3>
            <div class="shop-shelf-row">
                <div class="shop-shelf-track" id="${trackId}">
                    ${items.map((item) => renderCard(item, user)).join("")}
                </div>
                <button type="button" class="shop-shelf-next"
                        aria-label="Scroll ${label} shelf"
                        aria-controls="${trackId}" hidden>
                    <span aria-hidden="true">›</span>
                </button>
            </div>
        </section>`;
}

function wireShopShelves(user) {
    const stage = shopSection.querySelector("#shopPreviewStage");
    let lastCategory;
    let activeItemId;

    function showPreview(item = null) {
        const itemId = item?.id ?? null;
        if (itemId === activeItemId) return;
        activeItemId = itemId;

        const category = item?.category ?? "avatar";
        const equippedIds = user.equipped ?? [];

        // Build a new array. Never edit user.equipped or call saveEquipped here.
        const previewIds = equippedIds.filter((id) => {
            const equippedItem = shop.getItem(id);
            if (equippedItem?.category !== category) return false;
            return !item || equippedItem.slot !== item.slot;
        });

        if (item) previewIds.push(item.id);

        if (lastCategory !== category) {
            stage.replaceChildren();
            lastCategory = category;
        }

        const label = item ? `Previewing ${item.name}` : "Your current avatar";

        // Match your current Home renderStage call here.
        // Pass the same appearance/base arguments Home uses for this category.
        renderStage(stage, category, previewIds, label);
    }

    shopSection.querySelectorAll(".shop-card").forEach((card) => {
        const display = card.querySelector(".shop-display");
        const thumbnail = card.querySelector("[data-preview-item]");
        const item = shop.getItem(thumbnail.dataset.previewItem);

        // Keep the existing item-only render for the small display tile.
        renderStage(thumbnail, item.category, [item.id], "", false);

        card.addEventListener("pointerenter", (event) => {
            if (event.pointerType === "mouse") showPreview(item);
        });

        card.addEventListener("pointerleave", (event) => {
            if (event.pointerType === "mouse" && !card.contains(document.activeElement)) {
                showPreview();
            }
        });

        card.addEventListener("focusin", () => showPreview(item));

        card.addEventListener("focusout", (event) => {
            if (!card.contains(event.relatedTarget) && !card.matches(":hover")) {
                showPreview();
            }
        });

        // A separate button lets touch users preview without buying.
        display.addEventListener("click", () => showPreview(item));
    });

    shopSection.querySelectorAll(".shop-shelf-track").forEach((track) => {
        shelfObserver.observe(track);
        const arrow = track.nextElementSibling;

        arrow.addEventListener("click", () => {
            const end = track.scrollWidth - track.clientWidth;
            const atEnd = track.scrollLeft >= end - 2;
            const next = atEnd
                ? 0
                : Math.min(end, track.scrollLeft + track.clientWidth);

            track.scrollTo({ left: next });
        });
    });

    showPreview();
}

function renderShop() {
    // The old shelf elements are about to be replaced.
    shelfObserver.disconnect();

    const user = getCurrentUser();
    document.getElementById("counter").textContent = user?.balance ?? 0;

    if (!user) {
        shopSection.innerHTML = `
            <div class="shop-layout">
                <header class="panel-header"><h2>Shop</h2></header>
                <p>Sign in to earn points and buy items.</p>
            </div>`;
        return;
    }

    shopSection.innerHTML = `
        <div class="shop-layout">
            <header class="shop-sign-row">
                <h2 class="shop-sign">Shop</h2>
            </header>

            <div class="shop-floor">
                <div class="shop-preview-column">
                    <section class="shop-try-on" aria-labelledby="shopPreviewTitle">
                        <h3 id="shopPreviewTitle">Try it on</h3>
                        <div class="avatar-stage shop-live-stage" id="shopPreviewStage"></div>
                    </section>

                    <div class="shop-points">
                        <span class="visually-hidden">Your points: </span>
                        <span>${user.balance ?? 0}</span>
                        <span class="shop-points-dot" aria-hidden="true"></span>
                    </div>
                </div>

                <div class="shop-shelves">
                    ${shelfTypes.map((type) => renderShelf(type, user)).join("")}
                </div>
            </div>
        </div>`;

    wireShopShelves(user);
}

// Clicking Buy: purchase the item. Equip it from the Customize tab.
shopSection.addEventListener("click", async (event) => {
    const button = event.target.closest("button[data-item-id]");
    if (!button || button.disabled) return;

    // Purchases must use the currently signed-in account.
    if (!getCurrentUser()) return;

    const item = shop.getItem(button.dataset.itemId);
    if (!item) return;

    button.disabled = true; // stop double-clicks

    try {
        await buyItem(item.id);          // the database checks price, balance and ownership
    } catch (error) {
        console.error(error);
        alert("Couldn't buy the " + item.name + ": " + error.message);
        renderShop();
        return;
    }

    await refreshCurrentUser();          // re-renders the shop through the userChanged event
});

// Refresh the balance and shop when login state changes.
document.addEventListener("questmanager:userChanged", renderShop);

renderShop();