// ======================================================
// KONFIGURASI SUPABASE
// ======================================================

const SUPABASE_URL = "https://eavhaadhanoqrriuyfho.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_AhuYzVIZ0APDGivmvoKimA_hvHhkqgb";

const supabaseClient = window.supabase.createClient(
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY
);

const defaultMenus = [];
const defaultStocks = [];

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function today() {
  const date = new Date();
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");

  return `${y}-${m}-${d}`;
}

function formatRupiah(number) {
  return "Rp" + Number(number || 0).toLocaleString("id-ID");
}

function formatDate(dateString) {
  if (!dateString) return "-";

  const date = new Date(dateString + "T00:00:00");

  return date.toLocaleDateString("id-ID", {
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


// ======================================================
// DATA APLIKASI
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


// ======================================================
// NOTIFIKASI
// ======================================================

function showToast(message) {
  const toast = document.getElementById("toast");

  toast.textContent = message;
  toast.classList.add("show");

  clearTimeout(showToast.timer);

  showToast.timer = setTimeout(() => {
    toast.classList.remove("show");
  }, 3000);
}


// ======================================================
// MEMUAT DATA SUPABASE
// ======================================================

async function loadRemoteData() {
  const [
    menuResult,
    stockResult,
    recipeResult,
    transactionResult,
    detailResult,
    logResult,
    closedResult
  ] = await Promise.all([
    supabaseClient
      .from("menu")
      .select("id,nama,harga,kategori,aktif")
      .eq("aktif", true)
      .order("id"),

    supabaseClient
      .from("bahan")
      .select("id,nama,satuan,stok,stok_minimum")
      .order("id"),

    supabaseClient
      .from("resep_menu")
      .select("menu_id,bahan_id,jumlah"),

    supabaseClient
      .from("transaksi")
      .select("id,nomor_meja,nama_pelanggan,tanggal,total,metode_pembayaran,created_at")
      .order("created_at", { ascending: false }),

    supabaseClient
      .from("detail_transaksi")
      .select("transaksi_id,menu_id,nama_menu,jumlah,harga,subtotal"),

    supabaseClient
      .from("stock_logs")
      .select("id,bahan_id,nama_bahan,aktivitas,jumlah,keterangan,created_at")
      .order("created_at", { ascending: false })
      .limit(300),

    supabaseClient
      .from("closed_days")
      .select("tanggal,closed_at")
  ]);

  const results = [
    menuResult,
    stockResult,
    recipeResult,
    transactionResult,
    detailResult,
    logResult,
    closedResult
  ];

  const failed = results.find(result => result.error);

  if (failed) {
    throw failed.error;
  }

  // RESEP MENU
  const recipesByMenu = {};

  recipeResult.data.forEach(recipe => {
    if (!recipesByMenu[recipe.menu_id]) {
      recipesByMenu[recipe.menu_id] = [];
    }

    recipesByMenu[recipe.menu_id].push({
      stock: String(recipe.bahan_id),
      qty: Number(recipe.jumlah)
    });
  });

  // MENU
  data.menus = menuResult.data.map(menu => ({
    id: Number(menu.id),
    name: menu.nama,
    price: Number(menu.harga),
    category: menu.kategori || "Makanan",
    emoji: menu.kategori === "Minuman" ? "🥤" : "🍢",
    ingredients: recipesByMenu[menu.id] || []
  }));

  // STOK
  data.stocks = stockResult.data.map(stock => ({
    id: String(stock.id),
    name: stock.nama,
    qty: Number(stock.stok),
    unit: stock.satuan,
    minimum: Number(stock.stok_minimum || 0)
  }));

  // DETAIL TRANSAKSI
  const detailsByTransaction = {};

  detailResult.data.forEach(detail => {
    if (!detailsByTransaction[detail.transaksi_id]) {
      detailsByTransaction[detail.transaksi_id] = [];
    }

    detailsByTransaction[detail.transaksi_id].push({
      id: Number(detail.menu_id),
      name: detail.nama_menu,
      price: Number(detail.harga),
      qty: Number(detail.jumlah),
      subtotal: Number(detail.subtotal),
      ingredients: []
    });
  });

  // TRANSAKSI
  data.transactions = transactionResult.data.map(transaction => {
    const created = new Date(transaction.created_at);

    return {
      id: Number(transaction.id),
      date: transaction.tanggal,
      time: created.toLocaleTimeString("id-ID", {
        hour: "2-digit",
        minute: "2-digit"
      }),
      table: transaction.nomor_meja == null
        ? "-"
        : String(transaction.nomor_meja),
      customer: transaction.nama_pelanggan || "",
      payment: transaction.metode_pembayaran,
      total: Number(transaction.total),
      items: detailsByTransaction[transaction.id] || []
    };
  });

  // RIWAYAT STOK
  data.stockLogs = logResult.data.map(log => {
    const created = new Date(log.created_at);

    return {
      date:
        created.getFullYear() + "-" +
        String(created.getMonth() + 1).padStart(2, "0") + "-" +
        String(created.getDate()).padStart(2, "0"),

      time: created.toLocaleTimeString("id-ID", {
        hour: "2-digit",
        minute: "2-digit"
      }),

      stockName: log.nama_bahan,
      type: log.aktivitas,
      qty: Number(log.jumlah),
      note: log.keterangan || ""
    };
  });

  data.closedDays = closedResult.data.map(item => item.tanggal);

  renderDashboard();
  renderMenus();
  renderCart();
  renderStocks();
  renderHistory();
  updateMenuStockOptions();
}

function saveData() {
  // Data utama disimpan di Supabase.
}


// ======================================================
// DATA BANTUAN
// ======================================================

function getTodayTransactions() {
  return data.transactions.filter(item => item.date === today());
}

function getStock(stockId) {
  return data.stocks.find(item => item.id === String(stockId));
}

function getStockName(stockId) {
  return getStock(stockId)?.name || stockId;
}


// ======================================================
// NAVIGASI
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

  document.getElementById("pageTitle").textContent =
    titles[pageName] || "LALALA";

  document.getElementById("sidebar").classList.remove("open");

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

document.getElementById("mobileMenu").addEventListener("click", () => {
  document.getElementById("sidebar").classList.toggle("open");
});

document.getElementById("todayText").textContent =
  new Date().toLocaleDateString("id-ID", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric"
  });


// ======================================================
// DASHBOARD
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

  document.getElementById("dashRevenue").textContent =
    formatRupiah(revenue);

  document.getElementById("dashTransactions").textContent =
    transactions.length;

  document.getElementById("dashItems").textContent =
    totalItems;

  document.getElementById("dashTransfer").textContent =
    formatRupiah(transfer);

  // RINGKASAN STOK
  const stockContainer = document.getElementById("dashboardStocks");

  stockContainer.innerHTML = data.stocks.map(stock => {
    const minimum = stock.minimum || 0;

    let status = "Aman";

    if (stock.qty <= 0) {
      status = "Habis";
    } else if (minimum > 0 && stock.qty <= minimum) {
      status = "Menipis";
    }

    const percent = minimum > 0
      ? Math.min(100, (stock.qty / (minimum * 2)) * 100)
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
  }).join("") || `
    <p style="color:#89948d;font-size:12px">
      Belum ada bahan stok.
    </p>
  `;

  // MENU TERLARIS
  const sold = {};

  transactions.forEach(transaction => {
    transaction.items.forEach(item => {
      sold[item.name] = (sold[item.name] || 0) + item.qty;
    });
  });

  const popular = Object.entries(sold)
    .sort((a, b) => b[1] - a[1]);

  document.getElementById("popularMenus").innerHTML =
    popular.length
      ? popular.slice(0, 6).map(([name, qty]) => `
          <div class="popular-item">
            <span>${escapeHTML(name)}</span>
            <strong>${qty} porsi</strong>
          </div>
        `).join("")
      : `
          <p style="color:#89948d;font-size:12px;padding:12px 0">
            Belum ada menu terjual hari ini.
          </p>
        `;
}


// ======================================================
// KATEGORI MENU
// ======================================================

function renderCategoryButtons() {
  const categories = [
    "Semua",
    ...new Set(data.menus.map(menu => menu.category))
  ];

  const container = document.getElementById("categoryFilter");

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

      renderCategoryButtons();
      renderMenus();
    });
  });
}


// ======================================================
// MENU KASIR
// ======================================================

function renderMenus() {
  const search = document.getElementById("menuSearch")
    .value
    .toLowerCase();

  renderCategoryButtons();

  const menus = data.menus.filter(menu => {
    const matchSearch = menu.name.toLowerCase().includes(search);

    const matchCategory =
      selectedCategory === "Semua" ||
      menu.category === selectedCategory;

    return matchSearch && matchCategory;
  });

  document.getElementById("menuGrid").innerHTML = menus.map(menu => `
    <div class="menu-card-wrap">

      <button
        class="menu-card"
        data-menu-id="${menu.id}"
        type="button"
      >
        <div class="menu-emoji">
          ${escapeHTML(menu.emoji || "🍽️")}
        </div>

        <h4>${escapeHTML(menu.name)}</h4>

        <strong>${formatRupiah(menu.price)}</strong>
      </button>

      <button
        class="card-edit-button"
        data-edit-menu="${menu.id}"
        type="button"
        title="Edit menu"
      >
        Edit
      </button>

    </div>
  `).join("") || `
    <p style="color:#89948d;font-size:12px">
      Menu tidak ditemukan.
    </p>
  `;

  document.querySelectorAll("[data-menu-id]").forEach(button => {
    button.addEventListener("click", () => {
      addToCart(Number(button.dataset.menuId));
    });
  });

  document.querySelectorAll("[data-edit-menu]").forEach(button => {
    button.addEventListener("click", () => {
      openEditMenu(Number(button.dataset.editMenu));
    });
  });
}

document.getElementById("menuSearch").addEventListener("input", renderMenus);


// ======================================================
// KERANJANG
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
  const container = document.getElementById("cartItems");

  const totalQty = cart.reduce(
    (sum, item) => sum + item.qty,
    0
  );

  const total = getCartTotal();

  document.getElementById("cartCount").textContent =
    `${totalQty} item`;

  document.getElementById("cartTotal").textContent =
    formatRupiah(total);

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
          <strong>
            ${formatRupiah(item.price * item.qty)}
          </strong>

          <div class="quantity-control">
            <button data-minus="${item.id}" type="button">−</button>
            <span>${item.qty}</span>
            <button data-plus="${item.id}" type="button">+</button>
          </div>
        </div>

      </div>
    `).join("");

    document.querySelectorAll("[data-minus]").forEach(button => {
      button.addEventListener("click", () => {
        changeCartQty(Number(button.dataset.minus), -1);
      });
    });

    document.querySelectorAll("[data-plus]").forEach(button => {
      button.addEventListener("click", () => {
        changeCartQty(Number(button.dataset.plus), 1);
      });
    });
  }

  updateCashPayment();
}


// ======================================================
// METODE PEMBAYARAN DAN KEMBALIAN
// ======================================================

const cashPaymentFields = document.getElementById("cashPaymentFields");
const cashReceivedInput = document.getElementById("cashReceived");
const cashChangeText = document.getElementById("cashChange");
const cashPaymentHint = document.getElementById("cashPaymentHint");

function updateCashPayment() {
  const total = getCartTotal();
  const received = Number(cashReceivedInput.value || 0);

  if (selectedPayment !== "Tunai") {
    cashPaymentFields.style.display = "none";
    return;
  }

  cashPaymentFields.style.display = "block";

  const change = received - total;

  cashChangeText.textContent =
    formatRupiah(Math.max(0, change));

  if (!cart.length) {
    cashPaymentHint.textContent =
      "Tambahkan pesanan terlebih dahulu.";
    cashPaymentHint.style.color = "#89948d";
    return;
  }

  if (!cashReceivedInput.value) {
    cashPaymentHint.textContent =
      "Masukkan jumlah uang yang diterima.";
    cashPaymentHint.style.color = "#89948d";
    return;
  }

  if (received < total) {
    cashPaymentHint.textContent =
      `Uang masih kurang ${formatRupiah(total - received)}.`;

    cashPaymentHint.style.color = "#dc5656";
    return;
  }

  cashPaymentHint.textContent =
    `Pembayaran cukup. Kembalian ${formatRupiah(change)}.`;

  cashPaymentHint.style.color = "#168653";
}

cashReceivedInput.addEventListener("input", updateCashPayment);

document.querySelectorAll(".payment-btn").forEach(button => {
  button.addEventListener("click", () => {
    selectedPayment = button.dataset.payment;

    document.querySelectorAll(".payment-btn").forEach(item => {
      item.classList.toggle("active", item === button);
    });

    updateCashPayment();
  });
});


// ======================================================
// CEK KETERSEDIAAN STOK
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
// MENYELESAIKAN TRANSAKSI
// ======================================================

document.getElementById("checkoutButton").addEventListener("click", async () => {
  if (!cart.length) {
    showToast("Pilih menu terlebih dahulu.");
    return;
  }

  const tableInput = document.getElementById("tableNumber");
  const customerInput = document.getElementById("customerName");

  const table = tableInput.value.trim();
  const customer = customerInput.value.trim();

  if (
    !table ||
    !Number.isInteger(Number(table)) ||
    Number(table) < 1 ||
    Number(table) > 20
  ) {
    showToast("Masukkan nomor meja 1 sampai 20.");
    tableInput.focus();
    return;
  }

  const total = getCartTotal();

  // VALIDASI PEMBAYARAN TUNAI
  if (selectedPayment === "Tunai") {
    const received = Number(cashReceivedInput.value);

    if (
      !cashReceivedInput.value ||
      !Number.isFinite(received) ||
      received < total
    ) {
      showToast("Uang diterima belum mencukupi total pembayaran.");
      cashReceivedInput.focus();
      return;
    }
  }

  // VALIDASI STOK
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

  const button = document.getElementById("checkoutButton");

  button.disabled = true;
  button.textContent = "Memproses...";

  try {
    const { error } = await supabaseClient.rpc("proses_transaksi", {
      p_nomor_meja: Number(table),
      p_nama_pelanggan: customer,
      p_total: total,
      p_metode_pembayaran: selectedPayment,
      p_items: items
    });

    if (error) throw error;

    cart = [];

    tableInput.value = "";
    customerInput.value = "";
    cashReceivedInput.value = "";

    await loadRemoteData();

    showToast("Pesanan berhasil disimpan!");

  } catch (error) {
    console.error("Gagal menyimpan transaksi:", error);

    showToast(
      error.message || "Transaksi gagal disimpan."
    );

  } finally {
    button.disabled = false;
    button.textContent = "Selesaikan Pesanan";
    updateCashPayment();
  }
});


// ======================================================
// MANAJEMEN STOK
// ======================================================

function renderStocks() {
  const container = document.getElementById("stockGrid");

  container.innerHTML = data.stocks.map(stock => {
    let status = "Tersedia";

    if (stock.qty <= 0) {
      status = "Habis";
    } else if (stock.minimum > 0 && stock.qty <= stock.minimum) {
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
            <button
              data-edit-stock="${escapeHTML(stock.id)}"
              type="button"
            >
              Edit
            </button>

            <button
              data-add-stock="${escapeHTML(stock.id)}"
              type="button"
            >
              + Tambah
            </button>
          </div>
        </div>

      </div>
    `;
  }).join("") || `
    <p style="color:#89948d;font-size:12px">
      Belum ada bahan stok.
    </p>
  `;

  document.querySelectorAll("[data-add-stock]").forEach(button => {
    button.addEventListener("click", () => {
      openStockAddModal(button.dataset.addStock);
    });
  });

  document.querySelectorAll("[data-edit-stock]").forEach(button => {
    button.addEventListener("click", () => {
      openEditStock(button.dataset.editStock);
    });
  });

  renderStockLogs();
  updateMenuStockOptions();
}


// ======================================================
// RIWAYAT PERUBAHAN STOK
// ======================================================

function renderStockLogs() {
  const tbody = document.getElementById("stockLogTable");

  tbody.innerHTML = data.stockLogs.slice(0, 100).map(log => `
    <tr>
      <td>
        ${formatDate(log.date)}
        ${escapeHTML(log.time || "")}
      </td>

      <td>${escapeHTML(log.stockName)}</td>

      <td>
        <span style="
          color:${log.type === "Masuk" ? "#168653" : "#df8a34"};
          font-weight:700
        ">
          ${escapeHTML(log.type)}
        </span>
      </td>

      <td>
        ${log.type === "Masuk" ? "+" : "-"}${log.qty}
      </td>

      <td>${escapeHTML(log.note)}</td>
    </tr>
  `).join("") || `
    <tr>
      <td colspan="5" class="empty-table">
        Belum ada riwayat stok.
      </td>
    </tr>
  `;
}


// ======================================================
// TAMBAH STOK BARU
// ======================================================

document.getElementById("addStockForm").addEventListener("submit", async event => {
  event.preventDefault();

  const name = document.getElementById("newStockName").value.trim();
  const unit = document.getElementById("newStockUnit").value.trim();
  const qty = Number(document.getElementById("newStockQty").value);

  if (!name || !unit || !Number.isFinite(qty) || qty < 0) {
    showToast("Periksa kembali data stok.");
    return;
  }

  if (data.stocks.some(stock =>
    stock.name.toLowerCase() === name.toLowerCase()
  )) {
    showToast("Bahan tersebut sudah tersedia.");
    return;
  }

  const submitButton = event.target.querySelector('button[type="submit"]');

  submitButton.disabled = true;
  submitButton.textContent = "Menyimpan...";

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
    console.error("Gagal menambah bahan:", error);

    showToast(
      error.message || "Bahan stok gagal ditambahkan."
    );

  } finally {
    submitButton.disabled = false;
    submitButton.textContent = "+ Tambah Stok";
  }
});


// ======================================================
// MODAL TAMBAH STOK
// ======================================================

const stockAddModal = document.getElementById("stockAddModal");
const stockAddSelect = document.getElementById("stockAddSelect");
const stockAddQty = document.getElementById("stockAddQty");
const stockAddCurrent = document.getElementById("stockAddCurrent");
const stockAddPreview = document.getElementById("stockAddPreview");
const stockAddSave = document.getElementById("saveStockAdd");

function updateStockAddPreview() {
  const stock = getStock(stockAddSelect.value);
  const amount = Number(stockAddQty.value);

  if (!stock) {
    stockAddCurrent.textContent = "0";
    stockAddPreview.textContent = "—";
    return;
  }

  stockAddCurrent.textContent =
    `${stock.qty} ${stock.unit}`;

  if (!Number.isFinite(amount) || amount <= 0) {
    stockAddPreview.textContent = "—";
    return;
  }

  stockAddPreview.textContent =
    `${stock.qty + amount} ${stock.unit}`;
}

function openStockAddModal(stockId) {
  stockAddSelect.innerHTML = data.stocks.map(stock => `
    <option value="${escapeHTML(stock.id)}">
      ${escapeHTML(stock.name)} (${escapeHTML(stock.unit)})
    </option>
  `).join("");

  stockAddSelect.value = String(stockId);
  stockAddQty.value = "1";

  updateStockAddPreview();

  stockAddModal.classList.add("show");
  stockAddQty.focus();
}

function closeStockAddModal() {
  stockAddModal.classList.remove("show");
}

stockAddSelect.addEventListener("change", updateStockAddPreview);
stockAddQty.addEventListener("input", updateStockAddPreview);

document.getElementById("stockAddMinus").addEventListener("click", () => {
  stockAddQty.value = String(
    Math.max(0, Number(stockAddQty.value || 0) - 1)
  );

  updateStockAddPreview();
});

document.getElementById("stockAddPlus").addEventListener("click", () => {
  stockAddQty.value = String(
    Number(stockAddQty.value || 0) + 1
  );

  updateStockAddPreview();
});

document.getElementById("closeStockAddModal").addEventListener(
  "click",
  closeStockAddModal
);

document.getElementById("cancelStockAdd").addEventListener(
  "click",
  closeStockAddModal
);

stockAddModal.addEventListener("click", event => {
  if (event.target === stockAddModal) {
    closeStockAddModal();
  }
});

stockAddSave.addEventListener("click", async () => {
  const stockId = String(stockAddSelect.value);
  const amount = Number(stockAddQty.value);

  if (!stockId) {
    showToast("Pilih bahan terlebih dahulu.");
    return;
  }

  if (!Number.isFinite(amount) || amount <= 0) {
    showToast("Jumlah tambahan harus lebih dari 0.");
    stockAddQty.focus();
    return;
  }

  const stock = getStock(stockId);

  if (!stock) {
    showToast("Bahan tidak ditemukan.");
    return;
  }

  stockAddSave.disabled = true;
  stockAddSave.textContent = "Menyimpan...";

  try {
    const { error: updateError } = await supabaseClient
      .from("bahan")
      .update({
        stok: stock.qty + amount
      })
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
    console.error("Gagal menambah stok:", error);

    showToast(
      error.message || "Stok gagal ditambahkan."
    );

  } finally {
    stockAddSave.disabled = false;
    stockAddSave.textContent = "Simpan Stok";
  }
});


// ======================================================
// TAMBAH MENU
// ======================================================

function updateMenuStockOptions() {
  const select = document.getElementById("newMenuStock");

  if (!select) return;

  select.innerHTML =
    '<option value="">Tidak menggunakan stok</option>' +
    data.stocks.map(stock => `
      <option value="${escapeHTML(stock.id)}">
        ${escapeHTML(stock.name)} (${escapeHTML(stock.unit)})
      </option>
    `).join("");
}

const menuModal = document.getElementById("menuModal");

document.getElementById("openMenuModal").addEventListener("click", () => {
  updateMenuStockOptions();
  menuModal.classList.add("show");
});

document.getElementById("closeMenuModal").addEventListener("click", () => {
  menuModal.classList.remove("show");
});

document.getElementById("cancelMenuModal").addEventListener("click", () => {
  menuModal.classList.remove("show");
});

menuModal.addEventListener("click", event => {
  if (event.target === menuModal) {
    menuModal.classList.remove("show");
  }
});

document.getElementById("addMenuForm").addEventListener("submit", async event => {
  event.preventDefault();

  const name = document.getElementById("newMenuName").value.trim();
  const price = Number(document.getElementById("newMenuPrice").value);
  const category = document.getElementById("newMenuCategory").value.trim();
  const stockId = document.getElementById("newMenuStock").value;
  const usage = Number(document.getElementById("newMenuUsage").value);

  if (!name || !Number.isFinite(price) || price < 0) {
    showToast("Periksa nama dan harga menu.");
    return;
  }

  if (
    stockId &&
    (!Number.isFinite(usage) || usage <= 0)
  ) {
    showToast("Masukkan jumlah penggunaan bahan.");
    return;
  }

  if (data.menus.some(menu =>
    menu.name.toLowerCase() === name.toLowerCase()
  )) {
    showToast("Nama menu sudah digunakan.");
    return;
  }

  const submitButton = event.target.querySelector('button[type="submit"]');

  submitButton.disabled = true;
  submitButton.textContent = "Menyimpan...";

  try {
    const { data: insertedMenu, error } = await supabaseClient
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
          menu_id: insertedMenu.id,
          bahan_id: Number(stockId),
          jumlah: usage
        });

      if (recipeError) throw recipeError;
    }

    event.target.reset();

    menuModal.classList.remove("show");

    await loadRemoteData();

    showToast("Menu baru berhasil ditambahkan.");

  } catch (error) {
    console.error("Gagal menambah menu:", error);

    showToast(
      error.message || "Menu gagal ditambahkan."
    );

  } finally {
    submitButton.disabled = false;
    submitButton.textContent = "Simpan Menu";
  }
});


// ======================================================
// EDIT MENU
// ======================================================

const editMenuModal = document.getElementById("editMenuModal");

function openEditMenu(menuId) {
  const menu = data.menus.find(item => item.id === menuId);

  if (!menu) return;

  document.getElementById("editMenuId").value =
    String(menu.id);

  document.getElementById("editMenuName").value =
    menu.name;

  document.getElementById("editMenuPrice").value =
    String(menu.price);

  document.getElementById("editMenuCategory").value =
    menu.category;

  editMenuModal.classList.add("show");
}

function closeEditMenu() {
  editMenuModal.classList.remove("show");
}

document.getElementById("closeEditMenuModal").addEventListener(
  "click",
  closeEditMenu
);

document.getElementById("cancelEditMenu").addEventListener(
  "click",
  closeEditMenu
);

editMenuModal.addEventListener("click", event => {
  if (event.target === editMenuModal) {
    closeEditMenu();
  }
});

document.getElementById("editMenuForm").addEventListener("submit", async event => {
  event.preventDefault();

  const id = Number(document.getElementById("editMenuId").value);
  const name = document.getElementById("editMenuName").value.trim();
  const price = Number(document.getElementById("editMenuPrice").value);
  const category = document.getElementById("editMenuCategory").value.trim();

  if (!name || !Number.isFinite(price) || price < 0) {
    showToast("Periksa nama dan harga menu.");
    return;
  }

  if (data.menus.some(menu =>
    menu.id !== id &&
    menu.name.toLowerCase() === name.toLowerCase()
  )) {
    showToast("Nama menu sudah digunakan.");
    return;
  }

  const button = document.getElementById("saveEditMenu");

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

    showToast(
      error.message || "Menu gagal diperbarui."
    );

  } finally {
    button.disabled = false;
    button.textContent = "Simpan";
  }
});


// ======================================================
// HAPUS MENU
// ======================================================

document.getElementById("deleteMenuButton").addEventListener("click", async () => {
  const id = Number(document.getElementById("editMenuId").value);

  const menu = data.menus.find(item => item.id === id);

  if (!menu) return;

  if (cart.some(item => item.id === id)) {
    showToast("Hapus menu ini dari pesanan kasir terlebih dahulu.");
    return;
  }

  if (!confirm(
    `Hapus menu "${menu.name}" dari daftar kasir?\n\n` +
    `Riwayat transaksi penjualan tetap tersimpan.`
  )) {
    return;
  }

  const button = document.getElementById("deleteMenuButton");

  button.disabled = true;
  button.textContent = "Menghapus...";

  try {
    const { error } = await supabaseClient
      .from("menu")
      .update({ aktif: false })
      .eq("id", id);

    if (error) throw error;

    closeEditMenu();

    await loadRemoteData();

    showToast("Menu berhasil dihapus dari daftar.");

  } catch (error) {
    console.error(error);

    showToast(
      error.message || "Menu gagal dihapus."
    );

  } finally {
    button.disabled = false;
    button.textContent = "Hapus Menu";
  }
});


// ======================================================
// EDIT STOK
// ======================================================

const editStockModal = document.getElementById("editStockModal");

function openEditStock(stockId) {
  const stock = getStock(stockId);

  if (!stock) return;

  document.getElementById("editStockId").value =
    String(stock.id);

  document.getElementById("editStockName").value =
    stock.name;

  document.getElementById("editStockUnit").value =
    stock.unit;

  document.getElementById("editStockQty").value =
    String(stock.qty);

  editStockModal.classList.add("show");
}

function closeEditStock() {
  editStockModal.classList.remove("show");
}

document.getElementById("closeEditStockModal").addEventListener(
  "click",
  closeEditStock
);

document.getElementById("cancelEditStock").addEventListener(
  "click",
  closeEditStock
);

editStockModal.addEventListener("click", event => {
  if (event.target === editStockModal) {
    closeEditStock();
  }
});

document.getElementById("editStockForm").addEventListener("submit", async event => {
  event.preventDefault();

  const id = Number(document.getElementById("editStockId").value);
  const name = document.getElementById("editStockName").value.trim();
  const unit = document.getElementById("editStockUnit").value.trim();
  const qty = Number(document.getElementById("editStockQty").value);

  if (!name || !unit || !Number.isFinite(qty) || qty < 0) {
    showToast("Periksa data stok.");
    return;
  }

  if (data.stocks.some(stock =>
    Number(stock.id) !== id &&
    stock.name.toLowerCase() === name.toLowerCase()
  )) {
    showToast("Nama bahan sudah digunakan.");
    return;
  }

  const old = data.stocks.find(stock => Number(stock.id) === id);

  const button = document.getElementById("saveEditStock");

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

    showToast(
      error.message || "Stok gagal diperbarui."
    );

  } finally {
    button.disabled = false;
    button.textContent = "Simpan";
  }
});


// ======================================================
// HAPUS STOK
// ======================================================

document.getElementById("deleteStockButton").addEventListener("click", async () => {
  const id = Number(document.getElementById("editStockId").value);
  const stock = getStock(String(id));

  if (!stock) return;

  // Cek apakah bahan masih digunakan dalam keranjang
  const usedInCart = cart.some(item =>
    item.ingredients.some(ingredient =>
      String(ingredient.stock) === String(id)
    )
  );

  if (usedInCart) {
    showToast(
      "Bahan ini masih digunakan dalam pesanan. Hapus pesanan terkait terlebih dahulu."
    );
    return;
  }

  const confirmed = confirm(
    `Hapus bahan "${stock.name}"?\n\n` +
    `Bahan ini akan dihapus dari seluruh resep menu dan riwayat perubahan stoknya.\n\n` +
    `Riwayat transaksi penjualan tetap tersimpan.`
  );

  if (!confirmed) return;

  const button = document.getElementById("deleteStockButton");

  button.disabled = true;
  button.textContent = "Menghapus...";

  try {
    // 1. Hapus bahan dari seluruh resep menu
    const { error: recipeError } = await supabaseClient
      .from("resep_menu")
      .delete()
      .eq("bahan_id", id);

    if (recipeError) throw recipeError;

    // 2. Hapus riwayat perubahan stok bahan
    const { error: logError } = await supabaseClient
      .from("stock_logs")
      .delete()
      .eq("bahan_id", id);

    if (logError) throw logError;

    // 3. Hapus bahan dari tabel bahan
    const { error: stockError } = await supabaseClient
      .from("bahan")
      .delete()
      .eq("id", id);

    if (stockError) throw stockError;

    closeEditStock();

    await loadRemoteData();

    showToast(`Bahan "${stock.name}" berhasil dihapus.`);

  } catch (error) {
    console.error("Gagal menghapus stok:", error);

    showToast(
      error.message || "Stok gagal dihapus."
    );

  } finally {
    button.disabled = false;
    button.textContent = "Hapus Stok";
  }
});


// ======================================================
// RIWAYAT TRANSAKSI
// ======================================================

const historyDate = document.getElementById("historyDate");

historyDate.value = today();

historyDate.addEventListener("change", renderHistory);

function renderHistory() {
  const selectedDate = historyDate.value || today();

  const transactions = data.transactions.filter(
    item => item.date === selectedDate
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

  document.getElementById("historyRevenue").textContent =
    formatRupiah(revenue);

  document.getElementById("historyCount").textContent =
    transactions.length;

  document.getElementById("historyCash").textContent =
    formatRupiah(cash);

  document.getElementById("historyTransfer").textContent =
    formatRupiah(transfer);

  const tbody = document.getElementById("historyTable");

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

        <td>
          <strong>${formatRupiah(transaction.total)}</strong>
        </td>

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

  // STATUS TUTUP JUALAN
  const isClosed = data.closedDays.includes(selectedDate);

  document.getElementById("closeDayInfo").innerHTML = `
    <div>
      <strong>
        ${isClosed
          ? "Penjualan hari ini sudah diselesaikan."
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

  const finishButton = document.getElementById("finishDayButton");

  finishButton.disabled =
    selectedDate !== today() || isClosed;

  finishButton.style.opacity =
    finishButton.disabled ? "0.5" : "1";
}


// ======================================================
// MODAL TUTUP JUALAN
// ======================================================

const closeDayModal = document.getElementById("closeDayModal");
const closeDaySummary = document.getElementById("closeDaySummary");
const confirmCloseDayButton = document.getElementById("confirmCloseDay");

function hideCloseDayModal() {
  closeDayModal.classList.remove("show");
}

document.getElementById("finishDayButton").addEventListener("click", () => {
  const currentDate = today();

  if (data.closedDays.includes(currentDate)) {
    showToast("Penjualan hari ini sudah diselesaikan.");
    return;
  }

  const transactions = data.transactions.filter(
    item => item.date === currentDate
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

  closeDaySummary.innerHTML = `
    <div class="close-summary-row">
      <span>Tanggal</span>
      <strong>${formatDate(currentDate)}</strong>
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
  `;

  closeDayModal.classList.add("show");
});

document.getElementById("closeCloseDayModal").addEventListener(
  "click",
  hideCloseDayModal
);

document.getElementById("cancelCloseDay").addEventListener(
  "click",
  hideCloseDayModal
);

closeDayModal.addEventListener("click", event => {
  if (event.target === closeDayModal) {
    hideCloseDayModal();
  }
});

confirmCloseDayButton.addEventListener("click", async () => {
  const currentDate = today();

  if (data.closedDays.includes(currentDate)) {
    hideCloseDayModal();
    showToast("Penjualan hari ini sudah diselesaikan.");
    return;
  }

  confirmCloseDayButton.disabled = true;
  confirmCloseDayButton.textContent = "Memproses...";

  try {
    const { error } = await supabaseClient.rpc(
      "selesaikan_jualan_hari",
      {
        p_tanggal: currentDate
      }
    );

    if (error) throw error;

    hideCloseDayModal();

    await loadRemoteData();

    showToast("Jualan selesai. Stok berhasil diproses.");

  } catch (error) {
    console.error("Gagal menyelesaikan penjualan:", error);

    showToast(
      error.message || "Gagal menyelesaikan penjualan."
    );

  } finally {
    confirmCloseDayButton.disabled = false;
    confirmCloseDayButton.textContent = "Ya, Tutup Jualan";
  }
});


// ======================================================
// REALTIME SUPABASE
// ======================================================

async function initializeApp() {
  try {
    await loadRemoteData();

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

  } catch (error) {
    console.error("Gagal menghubungkan ke Supabase:", error);

    showToast(
      "Database belum terhubung: " +
      (error.message || "periksa koneksi")
    );
  }
}


// ======================================================
// JALANKAN APLIKASI
// ======================================================

initializeApp();