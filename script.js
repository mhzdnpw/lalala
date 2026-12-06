// ======================================================
// LALALA - SCRIPT.JS
// Versi pembaruan lengkap
// Data transaksi, stok, menu, resep, dan riwayat tetap di Supabase
// ======================================================


// ======================================================
// 1. KONFIGURASI SUPABASE
// ======================================================

const SUPABASE_URL = "https://eavhaadhanoqrriuyfho.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_AhuYzVIZ0APDGivmvoKimA_hvHhkqgb";

const supabaseClient = window.supabase.createClient(
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY
);


// ======================================================
// 2. DATA APLIKASI
// ======================================================

let data = {
  menus: [],
  stocks: [],
  transactions: [],
  stockLogs: [],
  closedDays: []
};

let cart = [];
let selectedPayment = "Tunai";
let selectedCategory = "Semua";
let realtimeChannel = null;
let pendingCloseDate = null;
let currentCloseDate = null;
let lastKnownDate = today();


// ======================================================
// 3. FUNGSI DASAR
// ======================================================

function today() {
  const d = new Date();

  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0")
  ].join("-");
}

function formatRupiah(value) {
  return "Rp" + Number(value || 0).toLocaleString("id-ID");
}

function formatDate(value) {
  if (!value) return "-";

  const parts = value.split("-").map(Number);

  return new Date(parts[0], parts[1] - 1, parts[2])
    .toLocaleDateString("id-ID", {
      day: "numeric",
      month: "long",
      year: "numeric"
    });
}

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  })[char]);
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function el(id) {
  return document.getElementById(id);
}

function showToast(message) {
  const toast = el("toast");
  if (!toast) return;

  toast.textContent = message;
  toast.classList.add("show");

  clearTimeout(showToast.timer);

  showToast.timer = setTimeout(() => {
    toast.classList.remove("show");
  }, 3000);
}

function getTodayTransactions() {
  return data.transactions.filter(item => item.date === today());
}

function getStock(stockId) {
  return data.stocks.find(
    item => String(item.id) === String(stockId)
  );
}

function getMonthTransactions(month = today().slice(0, 7)) {
  return data.transactions.filter(
    item => item.date?.slice(0, 7) === month
  );
}


// ======================================================
// 4. MEMUAT DATA DARI SUPABASE
// ======================================================

async function loadRemoteData() {
  // Setiap tabel dimuat terpisah agar satu tabel yang bermasalah
  // tidak membuat seluruh menu aplikasi terus menampilkan "Memuat...".
  const safeFetch = async (label, request) => {
    let timeoutId;
    try {
      // Batas waktu mencegah layar terus menampilkan "Memuat..."
      // jika koneksi/database tidak memberikan jawaban.
      const timeout = new Promise((_, reject) => {
        timeoutId = setTimeout(() => {
          reject(new Error(`Waktu tunggu tabel ${label} habis (15 detik).`));
        }, 15000);
      });
      const result = await Promise.race([request, timeout]);
      return { ...result, label };
    } catch (error) {
      return { data: null, error, label };
    } finally {
      clearTimeout(timeoutId);
    }
  };

  const [menuResult, stockResult, recipeResult, transactionResult,
    detailResult, logResult, closedResult] = await Promise.all([
    safeFetch("menu", supabaseClient.from("menu").select("id,nama,harga,kategori,aktif").eq("aktif", true).order("id")),
    safeFetch("bahan", supabaseClient.from("bahan").select("id,nama,satuan,stok,stok_minimum").order("id")),
    safeFetch("resep_menu", supabaseClient.from("resep_menu").select("menu_id,bahan_id,jumlah")),
    safeFetch("transaksi", supabaseClient.from("transaksi").select("id,nomor_meja,nama_pelanggan,tanggal,total,metode_pembayaran,created_at").order("created_at", { ascending: false })),
    safeFetch("detail_transaksi", supabaseClient.from("detail_transaksi").select("transaksi_id,menu_id,nama_menu,jumlah,harga,subtotal")),
    safeFetch("stock_logs", supabaseClient.from("stock_logs").select("id,bahan_id,nama_bahan,aktivitas,jumlah,keterangan,created_at").order("created_at", { ascending: false }).limit(1000)),
    safeFetch("closed_days", supabaseClient.from("closed_days").select("tanggal,closed_at"))
  ]);

  const results = [menuResult, stockResult, recipeResult, transactionResult,
    detailResult, logResult, closedResult];
  const failed = results.filter(result => result.error);
  failed.forEach(result => console.error(`Gagal memuat tabel ${result.label}:`, result.error));

  // Resep bahan per menu
  const recipes = {};
  if (!recipeResult.error) {
    (recipeResult.data || []).forEach(item => {
      if (!recipes[item.menu_id]) recipes[item.menu_id] = [];
      recipes[item.menu_id].push({ stock: String(item.bahan_id), qty: Number(item.jumlah) });
    });
  }

  // Menu: bila query resep gagal, pertahankan resep yang sudah pernah termuat.
  if (!menuResult.error) {
    const previousMenus = new Map(data.menus.map(menu => [String(menu.id), menu]));
    data.menus = (menuResult.data || []).map(item => {
      const previous = previousMenus.get(String(item.id));
      return {
        id: Number(item.id),
        name: item.nama,
        price: Number(item.harga),
        category: item.kategori || "Makanan",
        emoji: item.kategori === "Minuman" ? "🥤" : "🍢",
        ingredients: !recipeResult.error ? (recipes[item.id] || []) : (previous?.ingredients || [])
      };
    });
  }

  if (!stockResult.error) {
    data.stocks = (stockResult.data || []).map(item => ({
      id: String(item.id), name: item.nama, unit: item.satuan,
      qty: Number(item.stok), minimum: Number(item.stok_minimum || 0)
    }));
  }

  // Riwayat transaksi diperbarui bila kedua tabel transaksi berhasil dibaca.
  if (!transactionResult.error && !detailResult.error) {
    const details = {};
    (detailResult.data || []).forEach(item => {
      if (!details[item.transaksi_id]) details[item.transaksi_id] = [];
      details[item.transaksi_id].push({
        id: Number(item.menu_id), name: item.nama_menu,
        price: Number(item.harga), qty: Number(item.jumlah),
        subtotal: Number(item.subtotal)
      });
    });
    data.transactions = (transactionResult.data || []).map(item => {
      const created = new Date(item.created_at);
      return {
        id: Number(item.id), date: item.tanggal,
        time: created.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }),
        table: item.nomor_meja == null ? "-" : String(item.nomor_meja),
        customer: item.nama_pelanggan || "", payment: item.metode_pembayaran,
        total: Number(item.total), items: details[item.id] || []
      };
    });
  }

  if (!logResult.error) {
    data.stockLogs = (logResult.data || []).map(item => {
      const created = new Date(item.created_at);
      return {
        date: created.getFullYear() + "-" + String(created.getMonth() + 1).padStart(2, "0") + "-" + String(created.getDate()).padStart(2, "0"),
        time: created.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }),
        stockName: item.nama_bahan, type: item.aktivitas,
        qty: Number(item.jumlah), note: item.keterangan || ""
      };
    });
  }

  if (!closedResult.error) {
    data.closedDays = (closedResult.data || []).map(item => item.tanggal);
  }

  // Satu kegagalan saat merender komponen tidak boleh menghentikan komponen lain.
  const renderTasks = [
    ["Dashboard", renderDashboard],
    ["Menu kasir", renderMenus],
    ["Keranjang", renderCart],
    ["Stok", renderStocks],
    ["Riwayat", renderHistory],
    ["Pilihan bahan resep", updateMenuStockOptions],
    ["Nomor meja", updateTableNumber],
    ["Pengingat tutup jualan", updatePendingCloseBanner]
  ];
  renderTasks.forEach(([label, render]) => {
    try {
      render();
    } catch (error) {
      console.error(`Gagal menampilkan ${label}:`, error);
    }
  });

  if (failed.length) {
    showToast(`Sebagian data gagal dimuat (${failed.map(item => item.label).join(", ")}). Cek Console untuk detail.`);
  }
}

function saveData() {
  // Data utama tersimpan di Supabase.
}


// ======================================================
// 5. NAVIGASI DAN SIDEBAR
// ======================================================

function openPage(pageName) {
  document.querySelectorAll(".page").forEach(page => {
    page.classList.toggle("active", page.id === pageName);
  });

  document.querySelectorAll(".nav-link").forEach(button => {
    button.classList.toggle(
      "active",
      button.dataset.page === pageName
    );
  });

  const titles = {
    dashboard: "Dashboard",
    kasir: "Kasir",
    stok: "Stok Bahan",
    riwayat: "Riwayat Penjualan"
  };

  if (el("pageTitle")) {
    el("pageTitle").textContent = titles[pageName] || "LALALA";
  }

  el("sidebar")?.classList.remove("open");

  if (pageName === "dashboard") renderDashboard();
  if (pageName === "kasir") renderMenus();
  if (pageName === "stok") renderStocks();
  if (pageName === "riwayat") renderHistory();
}

document.querySelectorAll(".nav-link").forEach(button => {
  button.addEventListener("click", () => {
    openPage(button.dataset.page);
  });
});

document.querySelectorAll("[data-goto]").forEach(button => {
  button.addEventListener("click", () => {
    openPage(button.dataset.goto);
  });
});

el("mobileMenu")?.addEventListener("click", event => {
  event.stopPropagation();
  el("sidebar")?.classList.toggle("open");
});

// Tutup sidebar saat area luar diklik
document.addEventListener("click", event => {
  const sidebar = el("sidebar");
  const mobileMenu = el("mobileMenu");

  if (!sidebar?.classList.contains("open")) return;

  if (
    !sidebar.contains(event.target) &&
    !mobileMenu?.contains(event.target)
  ) {
    sidebar.classList.remove("open");
  }
});

if (el("todayText")) {
  el("todayText").textContent = new Date().toLocaleDateString(
    "id-ID",
    {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric"
    }
  );
}


// ======================================================
// 6. DASHBOARD
// ======================================================

function renderDashboard() {
  const transactions = getTodayTransactions();

  const revenue = transactions.reduce(
    (sum, item) => sum + item.total,
    0
  );

  const transfer = transactions
    .filter(item => item.payment === "Transfer")
    .reduce((sum, item) => sum + item.total, 0);

  const totalItems = transactions.reduce((sum, transaction) => {
    return sum + transaction.items.reduce(
      (itemSum, item) => itemSum + item.qty,
      0
    );
  }, 0);

  if (el("dashRevenue")) {
    el("dashRevenue").textContent = formatRupiah(revenue);
  }

  if (el("dashTransactions")) {
    el("dashTransactions").textContent = transactions.length;
  }

  if (el("dashItems")) {
    el("dashItems").textContent = totalItems;
  }

  if (el("dashTransfer")) {
    el("dashTransfer").textContent = formatRupiah(transfer);
  }

  // RINGKASAN STOK
  if (el("dashboardStocks")) {
    el("dashboardStocks").innerHTML = data.stocks.map(stock => {
      let status = "Aman";

      if (stock.qty <= 0) {
        status = "Habis";
      } else if (
        stock.minimum > 0 &&
        stock.qty <= stock.minimum
      ) {
        status = "Menipis";
      }

      const percent = stock.minimum > 0
        ? Math.min(100, stock.qty / (stock.minimum * 2) * 100)
        : Math.min(100, stock.qty);

      return `
        <div class="stock-mini">
          <div class="stock-mini-top">
            <h4>${escapeHTML(stock.name)}</h4>
            <strong>${stock.qty} ${escapeHTML(stock.unit)}</strong>
          </div>
          <small>${status}</small>
          <div class="stock-progress">
            <span style="width:${percent}%"></span>
          </div>
        </div>
      `;
    }).join("") || "<p>Belum ada bahan stok.</p>";
  }

  // MENU TERLARIS HARI INI
  const sold = {};

  transactions.forEach(transaction => {
    transaction.items.forEach(item => {
      sold[item.name] = (sold[item.name] || 0) + item.qty;
    });
  });

  const popular = data.menus
    .map(menu => ({
      name: menu.name,
      qty: sold[menu.name] || 0
    }))
    .sort((a, b) =>
      b.qty - a.qty || a.name.localeCompare(b.name)
    );

  if (el("popularMenus")) {
    el("popularMenus").innerHTML = popular.map(item => `
      <div class="popular-item">
        <span>${escapeHTML(item.name)}</span>
        <strong>${item.qty} porsi</strong>
      </div>
    `).join("") || "<p>Belum ada menu.</p>";
  }

  if (el("totalMenuSales")) {
    el("totalMenuSales").innerHTML = popular.map(item => {
      const menu = data.menus.find(m => m.name === item.name);
      const price = menu ? menu.price : 0;
      return `
        <tr>
          <td>${escapeHTML(item.name)}</td>
          <td>${item.qty} porsi</td>
          <td>${formatRupiah(item.qty * price)}</td>
        </tr>
      `;
    }).join("") || '<tr><td colspan="3">Belum ada data penjualan.</td></tr>';
  }

}


// ======================================================
// 7. GRAFIK OMZET DASHBOARD BULANAN
// ======================================================

// ======================================================
// 8. KATEGORI DAN MENU KASIR
// ======================================================

function renderCategoryButtons() {
  const container = el("categoryFilter");
  if (!container) return;

  const categories = [
    "Semua",
    ...new Set(data.menus.map(menu => menu.category))
  ];

  if (!categories.includes(selectedCategory)) {
    selectedCategory = "Semua";
  }

  container.innerHTML = categories.map(category => `
    <button
      class="filter-btn ${selectedCategory === category ? "active" : ""}"
      data-category="${escapeHTML(category)}"
      type="button"
    >
      ${escapeHTML(category)}
    </button>
  `).join("");

  container.querySelectorAll(".filter-btn").forEach(button => {
    button.addEventListener("click", () => {
      selectedCategory = button.dataset.category;
      renderMenus();
    });
  });
}

function renderMenus() {
  const container = el("menuGrid");
  if (!container) return;

  const search = (el("menuSearch")?.value || "").toLowerCase();

  renderCategoryButtons();

  const menus = data.menus.filter(menu => {
    const matchSearch = menu.name.toLowerCase().includes(search);

    const matchCategory =
      selectedCategory === "Semua" ||
      menu.category === selectedCategory;

    return matchSearch && matchCategory;
  });

  container.innerHTML = menus.map(menu => `
    <div class="menu-card-wrap">
      <button class="menu-card"
              data-menu-id="${menu.id}"
              type="button">
        <div class="menu-emoji">${escapeHTML(menu.emoji)}</div>
        <h4>${escapeHTML(menu.name)}</h4>
        <strong>${formatRupiah(menu.price)}</strong>
      </button>

      <button class="card-edit-button"
              data-edit-menu="${menu.id}"
              type="button">
        Edit
      </button>
    </div>
  `).join("") || "<p>Menu tidak ditemukan.</p>";

  container.querySelectorAll("[data-menu-id]").forEach(button => {
    button.addEventListener("click", () => {
      addToCart(Number(button.dataset.menuId));
    });
  });

  container.querySelectorAll("[data-edit-menu]").forEach(button => {
    button.addEventListener("click", () => {
      openEditMenu(Number(button.dataset.editMenu));
    });
  });
}

el("menuSearch")?.addEventListener("input", renderMenus);


// ======================================================
// 9. KERANJANG
// ======================================================

function addToCart(menuId) {
  const menu = data.menus.find(item => item.id === menuId);
  if (!menu) return;

  const existing = cart.find(item => item.id === menuId);

  if (existing) {
    existing.qty++;
  } else {
    cart.push({
      id: menu.id,
      name: menu.name,
      price: menu.price,
      qty: 1,
      ingredients: clone(menu.ingredients || [])
    });
  }

  renderCart();
}

function changeCartQty(menuId, change) {
  const item = cart.find(menu => menu.id === menuId);
  if (!item) return;

  item.qty += change;

  if (item.qty <= 0) {
    cart = cart.filter(menu => menu.id !== menuId);
  }

  renderCart();
}

function getCartTotal() {
  return cart.reduce(
    (sum, item) => sum + item.price * item.qty,
    0
  );
}

function renderCart() {
  const container = el("cartItems");
  if (!container) return;

  const totalQty = cart.reduce(
        (sum, item) => sum + item.qty,
    0
  );

  if (el("cartCount")) {
    el("cartCount").textContent = `${totalQty} item`;
  }

  if (el("cartTotal")) {
    el("cartTotal").textContent = formatRupiah(getCartTotal());
  }

  if (!cart.length) {
    container.innerHTML = `
      <div class="empty-cart">
        <span>🛒</span>
        <p>Belum ada pesanan</p>
        <small>Pilih menu untuk memulai pesanan.</small>
      </div>
    `;
  } else {
    container.innerHTML = cart.map(item => `
      <div class="cart-item">
        <div>
          <h4>${escapeHTML(item.name)}</h4>
          <small>${formatRupiah(item.price)} / porsi</small>
        </div>

        <div class="cart-item-right">
          <strong>${formatRupiah(item.price * item.qty)}</strong>

          <div class="quantity-control">
            <button data-minus="${item.id}" type="button">−</button>
            <span>${item.qty}</span>
            <button data-plus="${item.id}" type="button">+</button>
          </div>
        </div>
      </div>
    `).join("");

    container.querySelectorAll("[data-minus]").forEach(button => {
      button.addEventListener("click", () => {
        changeCartQty(Number(button.dataset.minus), -1);
      });
    });

    container.querySelectorAll("[data-plus]").forEach(button => {
      button.addEventListener("click", () => {
        changeCartQty(Number(button.dataset.plus), 1);
      });
    });
  }

  updateCashPayment();
}


// ======================================================
// 10. PEMBAYARAN TUNAI DAN TRANSFER
// ======================================================

const cashReceivedInput = el("cashReceived");

function updateCashPayment() {
  if (!el("cashPaymentFields")) return;

  const total = getCartTotal();
  const received = Number(cashReceivedInput?.value || 0);

  if (selectedPayment !== "Tunai") {
    el("cashPaymentFields").style.display = "none";
    return;
  }

  el("cashPaymentFields").style.display = "block";

  if (el("cashChange")) {
    el("cashChange").textContent = formatRupiah(
      Math.max(0, received - total)
    );
  }

  const hint = el("cashPaymentHint");
  if (!hint) return;

  if (!cart.length) {
    hint.textContent = "Tambahkan pesanan terlebih dahulu.";
    hint.style.color = "";
    return;
  }

  if (!cashReceivedInput?.value) {
    hint.textContent = "Masukkan jumlah uang yang diterima.";
    hint.style.color = "";
    return;
  }

  if (received < total) {
    hint.textContent =
      `Uang masih kurang ${formatRupiah(total - received)}.`;
    hint.style.color = "#dc5656";
    return;
  }

  hint.textContent =
    `Pembayaran cukup. Kembalian ${formatRupiah(received - total)}.`;
  hint.style.color = "#168653";
}

cashReceivedInput?.addEventListener("input", updateCashPayment);

document.querySelectorAll(".payment-btn").forEach(button => {
  button.addEventListener("click", () => {
    selectedPayment = button.dataset.payment;

    document.querySelectorAll(".payment-btn").forEach(item => {
      item.classList.toggle("active", item === button);
    });

    updateCashPayment();
  });
});

// Mendukung tombol nominal, termasuk tombol Rp1.000
document.querySelectorAll("[data-cash], [data-cash-add]").forEach(button => {
  button.addEventListener("click", () => {
    if (!cashReceivedInput) return;

    const amount = Number(
      button.dataset.cash ?? button.dataset.cashAdd ?? 0
    );

    cashReceivedInput.value =
      Number(cashReceivedInput.value || 0) + amount;

    updateCashPayment();
  });
});

el("cashExactButton")?.addEventListener("click", () => {
  if (!cashReceivedInput) return;

  cashReceivedInput.value = getCartTotal();
  updateCashPayment();
});


// ======================================================
// 11. NOMOR MEJA OTOMATIS 1-20 DAN BISA MANUAL
// ======================================================

function getAvailableTable() {
  const transactions = getTodayTransactions();

  if (!transactions.length) return 1;

  const latest = transactions.reduce((result, item) => {
    return Number(item.id) > Number(result.id) ? item : result;
  }, transactions[0]);

  const lastTable = Number(latest.table);

  if (
    Number.isInteger(lastTable) &&
    lastTable >= 1 &&
    lastTable <= 20
  ) {
    return lastTable === 20 ? 1 : lastTable + 1;
  }

  return 1;
}

function updateTableNumber() {
  const input = el("tableNumber");
  if (!input) return;

  if (input.dataset.manual !== "true") {
    input.value = getAvailableTable();
  }

  const hint = el("tableNumberHint");

  if (hint) {
    hint.textContent =
      "Nomor meja otomatis berputar 1–20. Kamu juga bisa mengubahnya manual.";
  }
}

el("tableNumber")?.addEventListener("input", () => {
  const input = el("tableNumber");
  if (!input) return;

  input.dataset.manual = "true";
});


// ======================================================
// 12. PENGECEKAN STOK PESANAN
// ======================================================

function checkCartStock() {
  const required = {};

  cart.forEach(item => {
    item.ingredients.forEach(ingredient => {
      required[ingredient.stock] =
        (required[ingredient.stock] || 0) +
        ingredient.qty * item.qty;
    });
  });

  for (const [stockId, qty] of Object.entries(required)) {
    const stock = getStock(stockId);

    if (!stock) {
      return `Bahan ${stockId} belum terdaftar di stok.`;
    }

    if (stock.qty < qty) {
      return (
        `Stok ${stock.name} tidak cukup. ` +
        `Tersedia ${stock.qty} ${stock.unit}, ` +
        `dibutuhkan ${qty} ${stock.unit}.`
      );
    }
  }

  return null;
}


// ======================================================
// 13. PENUTUPAN HARI SEBELUMNYA
// ======================================================

function getPendingCloseDates() {
  const dates = new Set();

  data.transactions.forEach(item => {
    if (
      item.date < today() &&
      !data.closedDays.includes(item.date)
    ) {
      dates.add(item.date);
    }
  });

  data.stockLogs.forEach(item => {
    if (
      item.date < today() &&
      item.type !== "Reset" &&
      !data.closedDays.includes(item.date)
    ) {
      dates.add(item.date);
    }
  });

  return [...dates].sort();
}

function updatePendingCloseBanner() {
  const banner = el("pendingCloseBanner");
  const text = el("pendingCloseText");
  const pending = getPendingCloseDates();

  if (!banner) return;

  if (!pending.length) {
    banner.style.display = "none";
    pendingCloseDate = null;
    return;
  }

  pendingCloseDate = pending[0];
  banner.style.display = "flex";

  if (text) {
    text.textContent =
      `Penjualan tanggal ${formatDate(pendingCloseDate)} belum diselesaikan. ` +
      "Selesaikan terlebih dahulu sebelum memulai aktivitas hari ini.";
  }
}

function ensurePreviousDayClosed() {
  const pending = getPendingCloseDates();

  if (!pending.length) return true;

  pendingCloseDate = pending[0];
  openCloseDayModal(pendingCloseDate);

  showToast("Selesaikan penjualan hari sebelumnya terlebih dahulu.");
  return false;
}

el("reviewPendingClose")?.addEventListener("click", () => {
  const pending = getPendingCloseDates();

  if (!pending.length) {
    updatePendingCloseBanner();
    return;
  }

  openCloseDayModal(pending[0]);
});


// ======================================================
// 14. SIMPAN TRANSAKSI
// ======================================================

el("checkoutButton")?.addEventListener("click", async () => {
  if (!ensurePreviousDayClosed()) return;

  if (!cart.length) {
    showToast("Pilih menu terlebih dahulu.");
    return;
  }

  const tableInput = el("tableNumber");
  const customerInput = el("customerName");

  const customer = customerInput?.value.trim() || "";
  const rawTable = tableInput?.value.trim() || "";

  let tableNumber = null;

  if (rawTable) {
    const parsed = Number(rawTable);

    if (
      !Number.isInteger(parsed) ||
      parsed < 1 ||
      parsed > 20
    ) {
      showToast("Nomor meja harus antara 1 sampai 20.");
      tableInput?.focus();
      return;
    }

    tableNumber = parsed;
  } else if (customer) {
    tableNumber = null;
  } else {
    tableNumber = getAvailableTable();
  }

  if (tableNumber === null && !customer) {
    showToast("Isi nomor meja atau nama pelanggan.");
    customerInput?.focus();
    return;
  }

  const total = getCartTotal();

  if (selectedPayment === "Tunai") {
    const received = Number(cashReceivedInput?.value || 0);

    if (
      !cashReceivedInput?.value ||
      !Number.isFinite(received) ||
      received < total
    ) {
      showToast("Uang diterima belum mencukupi total pembayaran.");
      cashReceivedInput?.focus();
      return;
    }
  }

  const stockError = checkCartStock();

  if (stockError) {
    showToast(stockError);
    return;
  }

  const items = cart.map(item => ({
    menu_id: item.id,
    nama_menu: item.name,
    jumlah: item.qty,
    harga: item.price,
    subtotal: item.price * item.qty
  }));

  const button = el("checkoutButton");

  button.disabled = true;
  button.textContent = "Memproses...";

  try {
    const { error } = await supabaseClient.rpc("proses_transaksi", {
      p_nomor_meja: tableNumber,
      p_nama_pelanggan: customer,
      p_total: total,
      p_metode_pembayaran: selectedPayment,
      p_items: items
    });

    if (error) throw error;

    cart = [];

    if (customerInput) customerInput.value = "";
    if (cashReceivedInput) cashReceivedInput.value = "";

    if (tableInput) {
      tableInput.dataset.manual = "";
    }

    await loadRemoteData();

    updateTableNumber();
    showToast("Pesanan berhasil disimpan!");

  } catch (error) {
    console.error("Gagal menyimpan transaksi:", error);
    showToast(error.message || "Transaksi gagal disimpan.");
  } finally {
    button.disabled = false;
    button.textContent = "Selesaikan Pesanan";
    renderCart();
  }
});


// ======================================================
// 15. MANAJEMEN STOK
// ======================================================

function renderStocks() {
  const container = el("stockGrid");
  if (!container) return;

  container.innerHTML = data.stocks.map(stock => {
    let status = "Tersedia";

    if (stock.qty <= 0) {
      status = "Habis";
    } else if (
      stock.minimum > 0 &&
      stock.qty <= stock.minimum
    ) {
      status = "Menipis";
    }

    return `
      <div class="stock-card">
        <div class="stock-card-top">
          <div class="stock-card-icon">📦</div>
          <small>${status}</small>
        </div>

        <h4>${escapeHTML(stock.name)}</h4>
        <div class="stock-number">${stock.qty}</div>
        <small>${escapeHTML(stock.unit)}</small>

        <div class="stock-card-bottom">
          <small>Stok tersedia</small>

          <div class="stock-card-actions">
            <button data-edit-stock="${stock.id}" type="button">Edit</button>
            <button data-add-stock="${stock.id}" type="button">+ Tambah</button>
          </div>
        </div>
      </div>
    `;
  }).join("") || "<p>Belum ada bahan stok.</p>";

  container.querySelectorAll("[data-add-stock]").forEach(button => {
    button.addEventListener("click", () => {
      if (!ensurePreviousDayClosed()) return;
      openStockAddModal(button.dataset.addStock);
    });
  });

  container.querySelectorAll("[data-edit-stock]").forEach(button => {
    button.addEventListener("click", () => {
      if (!ensurePreviousDayClosed()) return;
      openEditStock(button.dataset.editStock);
    });
  });

  renderStockLogs();
  updateMenuStockOptions();
}


// ======================================================
// 16. RIWAYAT STOK PER TANGGAL
// ======================================================

function setupStockLogDateFilter() {
  const tbody = el("stockLogTable");
  if (!tbody) return;

  const card = tbody.closest(".content-card");
  if (!card) return;

  let filter = el("stockLogDate");

  if (!filter) {
    const heading = card.querySelector(".card-heading");
    if (!heading) return;

    filter = document.createElement("input");
    filter.type = "date";
    filter.id = "stockLogDate";
    filter.value = today();
    filter.className = "stock-log-date-filter";

    heading.appendChild(filter);

    filter.addEventListener("change", renderStockLogs);
  }
}

function renderStockLogs() {
  const tbody = el("stockLogTable");
  if (!tbody) return;

  setupStockLogDateFilter();

  const selectedDate = el("stockLogDate")?.value || today();

  const logs = data.stockLogs.filter(
    log => log.date === selectedDate
  );

  tbody.innerHTML = logs.map(log => `
    <tr>
      <td>${formatDate(log.date)} ${escapeHTML(log.time)}</td>
      <td>${escapeHTML(log.stockName)}</td>
      <td>${escapeHTML(log.type)}</td>
      <td>
        ${log.type === "Masuk" ? "+" : "-"}${log.qty}
      </td>
      <td>${escapeHTML(log.note)}</td>
    </tr>
  `).join("") || `
    <tr>
      <td colspan="5" class="empty-table">
        Tidak ada perubahan stok pada tanggal ini.
      </td>
    </tr>
  `;
}


// ======================================================
// 17. TAMBAH BAHAN BARU
// ======================================================

el("addStockForm")?.addEventListener("submit", async event => {
  event.preventDefault();

  if (!ensurePreviousDayClosed()) return;

  const name = el("newStockName").value.trim();
  const unit = el("newStockUnit").value.trim();
  const qty = Number(el("newStockQty").value);

  if (!name || !unit || !Number.isFinite(qty) || qty < 0) {
    showToast("Periksa kembali data stok.");
    return;
  }

  if (data.stocks.some(item =>
    item.name.toLowerCase() === name.toLowerCase()
  )) {
    showToast("Bahan tersebut sudah tersedia.");
    return;
  }

  const button = event.target.querySelector(
    'button[type="submit"]'
  );

  button.disabled = true;
  button.textContent = "Menyimpan...";

  try {
    const { data: inserted, error } = await supabaseClient
      .from("bahan")
      .insert({
        nama: name,
        satuan: unit,
        stok: qty
      })
      .select("id")
      .single();

    if (error) throw error;

    if (qty > 0) {
      const { error: logError } = await supabaseClient
        .from("stock_logs")
        .insert({
          bahan_id: inserted.id,
          nama_bahan: name,
                    aktivitas: "Masuk",
          jumlah: qty,
          keterangan: "Stok awal"
        });

      if (logError) throw logError;
    }

    event.target.reset();

    await loadRemoteData();
    showToast("Bahan stok berhasil ditambahkan.");

  } catch (error) {
    console.error(error);
    showToast(error.message || "Bahan gagal ditambahkan.");
  } finally {
    button.disabled = false;
    button.textContent = "+ Tambah Stok";
  }
});


// ======================================================
// 18. MODAL TAMBAH STOK
// ======================================================

const stockAddModal = el("stockAddModal");

function updateStockAddPreview() {
  const select = el("stockAddSelect");
  const qtyInput = el("stockAddQty");

  if (!select || !qtyInput) return;

  const stock = getStock(select.value);
  const amount = Number(qtyInput.value);

  if (!stock) {
    el("stockAddCurrent").textContent = "0";
    el("stockAddPreview").textContent = "—";
    return;
  }

  el("stockAddCurrent").textContent =
    `${stock.qty} ${stock.unit}`;

  el("stockAddPreview").textContent =
    Number.isFinite(amount) && amount > 0
      ? `${stock.qty + amount} ${stock.unit}`
      : "—";
}

function openStockAddModal(stockId) {
  el("stockAddSelect").innerHTML = data.stocks.map(stock => `
    <option value="${escapeHTML(stock.id)}">
      ${escapeHTML(stock.name)} (${escapeHTML(stock.unit)})
    </option>
  `).join("");

  el("stockAddSelect").value = String(stockId);
  el("stockAddQty").value = "1";

  updateStockAddPreview();

  stockAddModal.classList.add("show");
  el("stockAddQty").focus();
}

function closeStockAddModal() {
  stockAddModal.classList.remove("show");
}

el("stockAddSelect")?.addEventListener(
  "change",
  updateStockAddPreview
);

el("stockAddQty")?.addEventListener(
  "input",
  updateStockAddPreview
);

el("stockAddMinus")?.addEventListener("click", () => {
  el("stockAddQty").value = Math.max(
    0,
    Number(el("stockAddQty").value || 0) - 1
  );

  updateStockAddPreview();
});

el("stockAddPlus")?.addEventListener("click", () => {
  el("stockAddQty").value =
    Number(el("stockAddQty").value || 0) + 1;

  updateStockAddPreview();
});

el("closeStockAddModal")?.addEventListener(
  "click",
  closeStockAddModal
);

el("cancelStockAdd")?.addEventListener(
  "click",
  closeStockAddModal
);

stockAddModal?.addEventListener("click", event => {
  if (event.target === stockAddModal) {
    closeStockAddModal();
  }
});

el("saveStockAdd")?.addEventListener("click", async () => {
  if (!ensurePreviousDayClosed()) return;

  const stockId = String(el("stockAddSelect").value);
  const amount = Number(el("stockAddQty").value);
  const stock = getStock(stockId);

  if (!stock || !Number.isFinite(amount) || amount <= 0) {
    showToast("Jumlah tambahan harus lebih dari 0.");
    return;
  }

  const button = el("saveStockAdd");

  button.disabled = true;
  button.textContent = "Menyimpan...";

  try {
    const { error: updateError } = await supabaseClient
      .from("bahan")
      .update({ stok: stock.qty + amount })
      .eq("id", Number(stockId));

    if (updateError) throw updateError;

    const { error: logError } = await supabaseClient
      .from("stock_logs")
      .insert({
        bahan_id: Number(stockId),
        nama_bahan: stock.name,
        aktivitas: "Masuk",
        jumlah: amount,
        keterangan: "Penambahan stok"
      });

    if (logError) throw logError;

    closeStockAddModal();

    await loadRemoteData();
    showToast("Stok berhasil ditambahkan.");

  } catch (error) {
    console.error(error);
    showToast(error.message || "Stok gagal ditambahkan.");
  } finally {
    button.disabled = false;
    button.textContent = "Simpan Stok";
  }
});


// ======================================================
// 19. TAMBAH MENU
// ======================================================

function updateMenuStockOptions() {
  const select = el("newMenuStock");
  if (!select) return;

  select.innerHTML =
    '<option value="">Tidak menggunakan stok</option>' +
    data.stocks.map(stock => `
      <option value="${escapeHTML(stock.id)}">
        ${escapeHTML(stock.name)} (${escapeHTML(stock.unit)})
      </option>
    `).join("");
}

const menuModal = el("menuModal");

el("openMenuModal")?.addEventListener("click", () => {
  updateMenuStockOptions();
  menuModal.classList.add("show");
});

function closeMenuModal() {
  menuModal.classList.remove("show");
}

el("closeMenuModal")?.addEventListener("click", closeMenuModal);
el("cancelMenuModal")?.addEventListener("click", closeMenuModal);

menuModal?.addEventListener("click", event => {
  if (event.target === menuModal) closeMenuModal();
});

el("addMenuForm")?.addEventListener("submit", async event => {
  event.preventDefault();

  const name = el("newMenuName").value.trim();
  const price = Number(el("newMenuPrice").value);
  const category = el("newMenuCategory").value.trim();
  const stockId = el("newMenuStock").value;
  const usage = Number(el("newMenuUsage").value);

  if (!name || !Number.isFinite(price) || price < 0) {
    showToast("Periksa nama dan harga menu.");
    return;
  }

  if (stockId && (!Number.isFinite(usage) || usage <= 0)) {
    showToast("Masukkan jumlah penggunaan bahan.");
    return;
  }

  if (data.menus.some(item =>
    item.name.toLowerCase() === name.toLowerCase()
  )) {
    showToast("Nama menu sudah digunakan.");
    return;
  }

  const button = event.target.querySelector(
    'button[type="submit"]'
  );

  button.disabled = true;
  button.textContent = "Menyimpan...";

  try {
    const { data: inserted, error } = await supabaseClient
      .from("menu")
      .insert({
        nama: name,
        harga: price,
        kategori: category,
        aktif: true
      })
      .select("id")
      .single();

    if (error) throw error;

    if (stockId && usage > 0) {
      const { error: recipeError } = await supabaseClient
        .from("resep_menu")
        .insert({
          menu_id: inserted.id,
          bahan_id: Number(stockId),
          jumlah: usage
        });

      if (recipeError) throw recipeError;
    }

    event.target.reset();
    closeMenuModal();

    await loadRemoteData();
    showToast("Menu baru berhasil ditambahkan.");

  } catch (error) {
    console.error(error);
    showToast(error.message || "Menu gagal ditambahkan.");
  } finally {
    button.disabled = false;
    button.textContent = "Simpan Menu";
  }
});


// ======================================================
// 20. EDIT MENU
// ======================================================

const editMenuModal = el("editMenuModal");

function openEditMenu(menuId) {
  const menu = data.menus.find(item => item.id === menuId);
  if (!menu) return;

  el("editMenuId").value = menu.id;
  el("editMenuName").value = menu.name;
  el("editMenuPrice").value = menu.price;
  el("editMenuCategory").value = menu.category;

  editMenuModal.classList.add("show");
}

function closeEditMenu() {
  editMenuModal.classList.remove("show");
}

el("closeEditMenuModal")?.addEventListener("click", closeEditMenu);
el("cancelEditMenu")?.addEventListener("click", closeEditMenu);

editMenuModal?.addEventListener("click", event => {
  if (event.target === editMenuModal) closeEditMenu();
});

el("editMenuForm")?.addEventListener("submit", async event => {
  event.preventDefault();

  const id = Number(el("editMenuId").value);
  const name = el("editMenuName").value.trim();
  const price = Number(el("editMenuPrice").value);
  const category = el("editMenuCategory").value.trim();

  if (!name || !Number.isFinite(price) || price < 0) {
    showToast("Periksa nama dan harga menu.");
    return;
  }

  if (data.menus.some(item =>
    item.id !== id &&
    item.name.toLowerCase() === name.toLowerCase()
  )) {
    showToast("Nama menu sudah digunakan.");
    return;
  }

  const button = el("saveEditMenu");

  button.disabled = true;
  button.textContent = "Menyimpan...";

  try {
    const { error } = await supabaseClient
      .from("menu")
      .update({
        nama: name,
        harga: price,
        kategori: category
      })
      .eq("id", id);

    if (error) throw error;

    closeEditMenu();

    await loadRemoteData();
    showToast("Menu berhasil diperbarui.");

  } catch (error) {
    console.error(error);
    showToast(error.message || "Menu gagal diperbarui.");
  } finally {
    button.disabled = false;
    button.textContent = "Simpan";
  }
});

// Menu dinonaktifkan, bukan dihapus.
// Riwayat transaksi lama tetap tersimpan.
el("deleteMenuButton")?.addEventListener("click", async () => {
  const id = Number(el("editMenuId").value);
  const menu = data.menus.find(item => item.id === id);

  if (!menu) return;

  if (cart.some(item => item.id === id)) {
    showToast("Hapus menu dari keranjang terlebih dahulu.");
    return;
  }

  if (!confirm(
    `Nonaktifkan menu "${menu.name}" dari daftar kasir?\n\n` +
    "Riwayat transaksi penjualan tetap tersimpan."
  )) return;

  const button = el("deleteMenuButton");

  button.disabled = true;
  button.textContent = "Memproses...";

  try {
    const { error } = await supabaseClient
      .from("menu")
      .update({ aktif: false })
      .eq("id", id);

    if (error) throw error;

    closeEditMenu();

    await loadRemoteData();
    showToast("Menu berhasil dinonaktifkan.");

  } catch (error) {
    console.error(error);
    showToast(error.message || "Menu gagal dinonaktifkan.");
  } finally {
    button.disabled = false;
    button.textContent = "Hapus Menu";
  }
});


// ======================================================
// 21. EDIT STOK
// ======================================================

const editStockModal = el("editStockModal");

function openEditStock(stockId) {
  const stock = getStock(stockId);
  if (!stock) return;

  el("editStockId").value = stock.id;
  el("editStockName").value = stock.name;
  el("editStockUnit").value = stock.unit;
  el("editStockQty").value = stock.qty;

  editStockModal.classList.add("show");
}

function closeEditStock() {
  editStockModal.classList.remove("show");
}

el("closeEditStockModal")?.addEventListener("click", closeEditStock);
el("cancelEditStock")?.addEventListener("click", closeEditStock);

editStockModal?.addEventListener("click", event => {
  if (event.target === editStockModal) closeEditStock();
});

el("editStockForm")?.addEventListener("submit", async event => {
  event.preventDefault();

  if (!ensurePreviousDayClosed()) return;

  const id = Number(el("editStockId").value);
  const name = el("editStockName").value.trim();
  const unit = el("editStockUnit").value.trim();
  const qty = Number(el("editStockQty").value);

  if (!name || !unit || !Number.isFinite(qty) || qty < 0) {
    showToast("Periksa data stok.");
    return;
  }

  if (data.stocks.some(item =>
    Number(item.id) !== id &&
    item.name.toLowerCase() === name.toLowerCase()
  )) {
    showToast("Nama bahan sudah digunakan.");
    return;
  }

  const old = getStock(id);
  const button = el("saveEditStock");

  button.disabled = true;
  button.textContent = "Menyimpan...";

  try {
    const { error } = await supabaseClient
      .from("bahan")
      .update({
        nama: name,
        satuan: unit,
        stok: qty
      })
      .eq("id", id);

    if (error) throw error;

    if (old && old.qty !== qty) {
      const { error: logError } = await supabaseClient
        .from("stock_logs")
        .insert({
          bahan_id: id,
          nama_bahan: name,
          aktivitas: qty > old.qty ? "Masuk" : "Penyesuaian",
          jumlah: Math.abs(qty - old.qty),
          keterangan: "Penyesuaian stok melalui Edit Stok"
        });

      if (logError) throw logError;
    }

    closeEditStock();

    await loadRemoteData();
    showToast("Stok berhasil diperbarui.");

  } catch (error) {
    console.error(error);
    showToast(error.message || "Stok gagal diperbarui.");
  } finally {
    button.disabled = false;
    button.textContent = "Simpan";
  }
});

// Penghapusan stok dinonaktifkan untuk melindungi data bahan,
// resep, dan riwayat stock_logs yang sudah tersimpan di Supabase.
el("deleteStockButton")?.addEventListener("click", () => {
  showToast("Penghapusan stok dinonaktifkan agar data dan riwayat tetap aman.");
});


// ======================================================
// 22. RIWAYAT PENJUALAN
// ======================================================

const historyDate = el("historyDate");
const historyPeriod = el("historyPeriod");

if (historyDate) {
  historyDate.value = today();
  historyDate.addEventListener("change", renderHistory);
}

historyPeriod?.addEventListener("change", renderHistory);

function getHistoryRange() {
  const selectedDate = historyDate?.value || today();
  const period = historyPeriod?.value || "day";
  const date = new Date(`${selectedDate}T00:00:00`);
  let start = new Date(date);
  let end = new Date(date);

  if (period === "week") {
    const day = (date.getDay() + 6) % 7;
    start.setDate(date.getDate() - day);
    end = new Date(start);
    end.setDate(start.getDate() + 6);
  } else if (period === "month") {
    start = new Date(date.getFullYear(), date.getMonth(), 1);
    end = new Date(date.getFullYear(), date.getMonth() + 1, 0);
  }

  const toISO = value => [
    value.getFullYear(),
    String(value.getMonth() + 1).padStart(2, "0"),
    String(value.getDate()).padStart(2, "0")
  ].join("-");

  return {
    selectedDate,
    period,
    startDate: toISO(start),
    endDate: toISO(end)
  };
}

function renderHistory() {
  if (!historyDate) return;

  const { selectedDate, period, startDate, endDate } = getHistoryRange();

  const transactions = data.transactions.filter(
    item => item.date >= startDate && item.date <= endDate
  );

  const periodLabel = el("historyPeriodLabel");
  if (periodLabel) {
    const labels = { day: "Rekap harian", week: "Rekap mingguan", month: "Rekap bulanan" };
    periodLabel.textContent = `${labels[period]}: ${formatDate(startDate)}${startDate !== endDate ? ` – ${formatDate(endDate)}` : ""}`;
  }

  const revenue = transactions.reduce(
    (sum, item) => sum + item.total,
    0
  );

  const cash = transactions
    .filter(item => item.payment === "Tunai")
    .reduce((sum, item) => sum + item.total, 0);

  const transfer = transactions
    .filter(item => item.payment === "Transfer")
    .reduce((sum, item) => sum + item.total, 0);

  if (el("historyRevenue")) {
    el("historyRevenue").textContent = formatRupiah(revenue);
  }

  if (el("historyCount")) {
    el("historyCount").textContent = transactions.length;
  }

  if (el("historyCash")) {
    el("historyCash").textContent = formatRupiah(cash);
  }

  if (el("historyTransfer")) {
    el("historyTransfer").textContent = formatRupiah(transfer);
  }

  // TABEL TRANSAKSI
  const tbody = el("historyTable");
    if (tbody) {
    tbody.innerHTML = transactions.map(transaction => {
      const itemsText = transaction.items.map(item =>
        `${escapeHTML(item.name)} (${item.qty})`
      ).join(", ");

      return `
        <tr>
          <td>${escapeHTML(transaction.time)}</td>
          <td>${escapeHTML(transaction.table)}</td>
          <td>${escapeHTML(transaction.customer || "-")}</td>
          <td>${itemsText}</td>
          <td><strong>${formatRupiah(transaction.total)}</strong></td>
          <td>${escapeHTML(transaction.payment)}</td>
        </tr>
      `;
    }).join("") || `
      <tr>
        <td colspan="6" class="empty-table">
          Belum ada transaksi pada tanggal ini.
        </td>
      </tr>
    `;
  }

  // PENJUALAN PER MENU PADA TANGGAL TERPILIH
  const menuSales = {};

  data.menus.forEach(menu => {
    menuSales[menu.id] = {
      name: menu.name,
      qty: 0,
      revenue: 0
    };
  });

  transactions.forEach(transaction => {
    transaction.items.forEach(item => {
      const key = item.id;

      if (!menuSales[key]) {
        menuSales[key] = {
          name: item.name,
          qty: 0,
          revenue: 0
        };
      }

      menuSales[key].qty += item.qty;
      menuSales[key].revenue += item.subtotal;
    });
  });

  const menuList = Object.values(menuSales)
    .sort((a, b) =>
      b.qty - a.qty || a.name.localeCompare(b.name)
    );

  if (el("historyMenuSales")) {
    el("historyMenuSales").innerHTML = menuList.map(item => `
      <tr>
        <td>${escapeHTML(item.name)}</td>
        <td>${item.qty} terjual</td>
        <td>${formatRupiah(item.revenue)}</td>
      </tr>
    `).join("") || '<tr><td colspan="3">Belum ada data menu.</td></tr>';
  }

  renderMonthlyHistoryChart();

  // STATUS PENUTUPAN
  const isClosed = data.closedDays.includes(selectedDate);

  if (el("closeDayInfo")) {
    el("closeDayInfo").innerHTML = `
      <div>
        <strong>
          ${isClosed
            ? "Penjualan tanggal ini sudah diselesaikan."
            : "Penjualan belum diselesaikan."}
        </strong>

        <p style="color:#89948d;font-size:11px;margin-top:5px">
          Tanggal: ${formatDate(selectedDate)}
        </p>
      </div>

      <span style="
        color:${isClosed ? "#168653" : "#df8a34"};
        font-weight:700
      ">
        ${isClosed ? "✓ Selesai" : "● Berjalan"}
      </span>
    `;
  }

  const finishButton = el("finishDayButton");

  if (finishButton) {
    finishButton.disabled = isClosed || selectedDate > today() || period !== "day";
    finishButton.style.opacity = finishButton.disabled ? "0.5" : "1";
    finishButton.title = period !== "day"
      ? "Pilih periode Harian untuk menutup penjualan satu tanggal."
      : "";
  }
}


// ======================================================
// 23. GRAFIK BULANAN DI RIWAYAT PENJUALAN
// ======================================================

function renderMonthlyHistoryChart() {
  const chart = el("historyChart");
  if (!chart) return;

  const { period, startDate, endDate } = getHistoryRange();
  const transactions = data.transactions.filter(
    item => item.date >= startDate && item.date <= endDate
  );

  const dailyRevenue = {};
  transactions.forEach(item => {
    dailyRevenue[item.date] = (dailyRevenue[item.date] || 0) + item.total;
  });

  const totalRevenue = transactions.reduce(
    (sum, item) => sum + item.total,
    0
  );
  const maxRevenue = Math.max(1, ...Object.values(dailyRevenue));

  const start = new Date(`${startDate}T00:00:00`);
  const end = new Date(`${endDate}T00:00:00`);
  const dates = [];
  for (const cursor = new Date(start); cursor <= end; cursor.setDate(cursor.getDate() + 1)) {
    const date = [
      cursor.getFullYear(),
      String(cursor.getMonth() + 1).padStart(2, "0"),
      String(cursor.getDate()).padStart(2, "0")
    ].join("-");
    dates.push(date);
  }

  const bars = dates.map(date => {
    const value = dailyRevenue[date] || 0;
    const height = value > 0 ? Math.max(3, value / maxRevenue * 100) : 0;
    const dateObject = new Date(`${date}T00:00:00`);
    const label = period === "month"
      ? String(dateObject.getDate())
      : dateObject.toLocaleDateString("id-ID", {
          day: "numeric",
          month: "short"
        });

    return `
      <div class="sales-chart-column" title="${formatDate(date)}: ${formatRupiah(value)}">
        <strong class="lalala-chart-value">${formatRupiah(value)}</strong>
        <div class="sales-chart-bar-track">
          <span style="height:${height}%"></span>
        </div>
        <small>${label}</small>
      </div>
    `;
  }).join("");

  const chartSubtitle = el("historyChartSubtitle");
  if (chartSubtitle) {
    chartSubtitle.textContent = period === "day"
      ? `Omzet pada ${formatDate(startDate)}`
      : period === "week"
        ? `Omzet harian ${formatDate(startDate)} sampai ${formatDate(endDate)}`
        : `Omzet harian selama ${formatDate(startDate).split(" ").slice(1).join(" ")}`;
  }

  chart.innerHTML = `
    <div class="sales-chart-total">
      <span>Total omzet periode ini</span>
      <strong>${formatRupiah(totalRevenue)}</strong>
    </div>
    <div class="sales-chart-bars ${period === "month" ? "monthly" : ""}">
      ${bars}
    </div>
  `;
}


// ======================================================
// 24. MODAL SELESAIKAN PENJUALAN
// ======================================================

const closeDayModal = el("closeDayModal");

function openCloseDayModal(targetDate = today()) {
  currentCloseDate = targetDate;

  if (data.closedDays.includes(targetDate)) {
    showToast("Penjualan tanggal ini sudah diselesaikan.");
    return;
  }

  const transactions = data.transactions.filter(
    item => item.date === targetDate
  );

  const revenue = transactions.reduce(
    (sum, item) => sum + item.total,
    0
  );

  const cash = transactions
    .filter(item => item.payment === "Tunai")
    .reduce((sum, item) => sum + item.total, 0);

  const transfer = transactions
    .filter(item => item.payment === "Transfer")
    .reduce((sum, item) => sum + item.total, 0);

  if (el("closeDaySummary")) {
    el("closeDaySummary").innerHTML = `
      <div class="close-summary-row">
        <span>Tanggal</span>
        <strong>${formatDate(targetDate)}</strong>
      </div>

      <div class="close-summary-row">
        <span>Total Transaksi</span>
        <strong>${transactions.length}</strong>
      </div>

      <div class="close-summary-row">
        <span>Pembayaran Tunai</span>
        <strong>${formatRupiah(cash)}</strong>
      </div>

      <div class="close-summary-row">
        <span>Pembayaran Transfer</span>
        <strong>${formatRupiah(transfer)}</strong>
      </div>

      <div class="close-summary-row">
        <span>Total Penjualan</span>
        <strong>${formatRupiah(revenue)}</strong>
      </div>

      <p style="margin-top:14px;color:#dc5656;font-size:12px">
        Stok bahan yang tersisa akan dicatat lalu dikosongkan.
      </p>
    `;
  }

  closeDayModal.classList.add("show");
}

function hideCloseDayModal() {
  closeDayModal.classList.remove("show");
}

el("finishDayButton")?.addEventListener("click", () => {
  const selectedDate = historyDate?.value || today();

  if (data.closedDays.includes(selectedDate)) {
    showToast("Penjualan tanggal ini sudah diselesaikan.");
    return;
  }

  openCloseDayModal(selectedDate);
});

el("closeCloseDayModal")?.addEventListener(
  "click",
  hideCloseDayModal
);

el("cancelCloseDay")?.addEventListener(
  "click",
  hideCloseDayModal
);

closeDayModal?.addEventListener("click", event => {
  if (event.target === closeDayModal) {
    hideCloseDayModal();
  }
});

el("confirmCloseDay")?.addEventListener("click", async () => {
  const targetDate = currentCloseDate || today();
  const button = el("confirmCloseDay");

  if (data.closedDays.includes(targetDate)) {
    hideCloseDayModal();
    showToast("Penjualan sudah diselesaikan.");
    return;
  }

  button.disabled = true;
  button.textContent = "Memproses...";

  try {
    const { error } = await supabaseClient.rpc(
      "selesaikan_jualan_hari",
      { p_tanggal: targetDate }
    );

    if (error) throw error;

    hideCloseDayModal();

    await loadRemoteData();

    showToast(
      `Penjualan ${formatDate(targetDate)} berhasil diselesaikan.`
    );

    updatePendingCloseBanner();

  } catch (error) {
    console.error(error);
    showToast(error.message || "Gagal menyelesaikan penjualan.");
  } finally {
    button.disabled = false;
    button.textContent = "Ya, Tutup Jualan";
  }
});


// ======================================================
// 25. CEK PERGANTIAN HARI OTOMATIS
// ======================================================

async function checkForNewDay() {
  const currentDate = today();

  if (currentDate !== lastKnownDate) {
    lastKnownDate = currentDate;

    try {
      await loadRemoteData();

      const pending = getPendingCloseDates();

      if (pending.length) {
        updatePendingCloseBanner();
        openCloseDayModal(pending[0]);
      } else {
        updateTableNumber();
      }

    } catch (error) {
      console.error(
        "Gagal memeriksa pergantian hari:",
        error
      );
    }
  }
}

setInterval(checkForNewDay, 60000);

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) checkForNewDay();
});

window.addEventListener("focus", checkForNewDay);


// ======================================================
// 26. CSS TAMBAHAN UNTUK GRAFIK DAN FILTER
// ======================================================

(function addLalalaStyles() {
  if (el("lalalaExtraStyles")) return;

  const style = document.createElement("style");
  style.id = "lalalaExtraStyles";

  style.textContent = `
    .lalala-chart-summary {
      display: flex;
      flex-direction: column;
      gap: 5px;
      margin: 8px 0 20px;
    }

    .lalala-chart-summary strong {
      font-size: 25px;
      font-weight: 800;
      color: #168653;
    }

    .lalala-chart-summary span {
      color: #89948d;
      font-size: 12px;
    }

    .lalala-month-chart {
      display: flex;
      align-items: flex-end;
      gap: 7px;
      min-height: 190px;
      padding: 12px 4px 4px;
      overflow-x: auto;
      border-bottom: 1px solid #e9eeeb;
    }

    .lalala-chart-column {
      flex: 1 0 25px;
      min-width: 25px;
      height: 170px;
      display: flex;
      flex-direction: column;
      justify-content: flex-end;
      align-items: center;
      gap: 8px;
    }

    .lalala-chart-track {
      height: 140px;
      width: 100%;
      display: flex;
      align-items: flex-end;
      justify-content: center;
      background: #f1f5f2;
      border-radius: 7px 7px 3px 3px;
      overflow: hidden;
    }

    .lalala-chart-bar {
      width: 100%;
      min-height: 0;
      background: linear-gradient(180deg, #36b77b, #168653);
      border-radius: 7px 7px 0 0;
      transition: height .25s ease;
    }

    .lalala-chart-column small {
      color: #89948d;
      font-size: 10px;
    }

    .stock-log-date-filter {
      max-width: 220px;
      margin-top: 12px;
      border: 1px solid #e3eae5;
      border-radius: 9px;
      padding: 9px 11px;
      background: #fff;
      color: #202b25;
      font: inherit;
    }

    @media (max-width: 600px) {
      .dashboard-chart-heading {
        align-items: flex-start;
        flex-direction: column;
      }

      .dashboard-chart-toggle {
        width: 100%;
      }

      .lalala-month-chart {
        gap: 5px;
      }

      .lalala-chart-column {
        flex-basis: 23px;
        min-width: 23px;
      }

      .lalala-chart-summary strong {
        font-size: 22px;
      }
    }
  `;

  document.head.appendChild(style);
})();


// ======================================================
// MODE GELAP
// ======================================================

function applyTheme(theme) {
  const isDark = theme === "dark";
  document.documentElement.classList.toggle("dark-mode", isDark);
  document.body.classList.toggle("dark-mode", isDark);

  const button = el("themeToggle");
  if (button) {
    button.setAttribute("aria-checked", String(isDark));
    button.setAttribute("aria-label", isDark ? "Aktifkan mode terang" : "Aktifkan mode gelap");
    button.setAttribute("title", isDark ? "Beralih ke mode terang" : "Beralih ke mode gelap");
    const label = button.querySelector(".theme-toggle-label");
    if (label) label.textContent = isDark ? "Gelap" : "Terang";
  }
}

const savedTheme = localStorage.getItem("lalala-theme") || "light";
applyTheme(savedTheme);

// Delegasi klik membuat saklar tetap bekerja walau elemen tombol dirender ulang.
document.addEventListener("click", event => {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const button = target.closest("#themeToggle");
  if (!button) return;
  event.preventDefault();
  const nextTheme = document.documentElement.classList.contains("dark-mode")
    ? "light"
    : "dark";
  try {
    localStorage.setItem("lalala-theme", nextTheme);
  } catch (error) {
    console.warn("Preferensi tema tidak dapat disimpan:", error);
  }
  applyTheme(nextTheme);
});

// ======================================================
// 27. REALTIME SUPABASE
// ======================================================

async function initializeApp() {
  try {
    await loadRemoteData();

    setupStockLogDateFilter();

    if (realtimeChannel) {
      await supabaseClient.removeChannel(realtimeChannel);
    }

    realtimeChannel = supabaseClient
      .channel("lalala-database-changes")

      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public"
        },
        async () => {
          try {
            await loadRemoteData();
          } catch (error) {
            console.error(
              "Gagal menyegarkan data:",
              error
            );
          }
        }
      )

      .subscribe();

    updateTableNumber();
    updatePendingCloseBanner();

    const pending = getPendingCloseDates();

    if (pending.length) {
      openCloseDayModal(pending[0]);
    }

  } catch (error) {
    console.error(
      "Gagal menghubungkan ke Supabase:",
      error
    );

    showToast(
      "Database belum terhubung: " +
      (error.message || "periksa koneksi")
    );
  }
}


// ======================================================
// 28. JALANKAN APLIKASI
// ======================================================

initializeApp();