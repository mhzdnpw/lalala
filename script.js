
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
    supabaseClient.from("menu").select("id,nama,harga,kategori,aktif").eq("aktif", true).order("id"),
    supabaseClient.from("bahan").select("id,nama,satuan,stok,stok_minimum").order("id"),
    supabaseClient.from("resep_menu").select("menu_id,bahan_id,jumlah"),
    supabaseClient.from("transaksi").select("id,nomor_meja,nama_pelanggan,tanggal,total,metode_pembayaran,created_at").order("created_at", { ascending: false }),
    supabaseClient.from("detail_transaksi").select("transaksi_id,menu_id,nama_menu,jumlah,harga,subtotal"),
    supabaseClient.from("stock_logs").select("id,bahan_id,nama_bahan,aktivitas,jumlah,keterangan,created_at").order("created_at", { ascending: false }).limit(300),
    supabaseClient.from("closed_days").select("tanggal,closed_at")
  ]);

  const results = [menuResult, stockResult, recipeResult, transactionResult, detailResult, logResult, closedResult];
  const failed = results.find(result => result.error);
  if (failed) throw failed.error;

  const recipesByMenu = {};
  recipeResult.data.forEach(recipe => {
    if (!recipesByMenu[recipe.menu_id]) recipesByMenu[recipe.menu_id] = [];
    recipesByMenu[recipe.menu_id].push({
      stock: String(recipe.bahan_id),
      qty: Number(recipe.jumlah)
    });
  });

  data.menus = menuResult.data.map(menu => ({
    id: Number(menu.id),
    name: menu.nama,
    price: Number(menu.harga),
    category: menu.kategori || "Makanan",
    emoji: menu.kategori === "Minuman" ? "🥤" : "🍢",
    ingredients: recipesByMenu[menu.id] || []
  }));

  data.stocks = stockResult.data.map(stock => ({
    id: String(stock.id),
    name: stock.nama,
    qty: Number(stock.stok),
    unit: stock.satuan
  }));

  const detailsByTransaction = {};
  detailResult.data.forEach(detail => {
    if (!detailsByTransaction[detail.transaksi_id]) detailsByTransaction[detail.transaksi_id] = [];
    detailsByTransaction[detail.transaksi_id].push({
      id: Number(detail.menu_id),
      name: detail.nama_menu,
      price: Number(detail.harga),
      qty: Number(detail.jumlah),
      subtotal: Number(detail.subtotal),
      ingredients: []
    });
  });

  data.transactions = transactionResult.data.map(transaction => {
    const created = new Date(transaction.created_at);
    return {
      id: Number(transaction.id),
      date: transaction.tanggal,
      time: created.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }),
      table: transaction.nomor_meja == null ? "-" : String(transaction.nomor_meja),
      customer: transaction.nama_pelanggan || "",
      payment: transaction.metode_pembayaran,
      total: Number(transaction.total),
      items: detailsByTransaction[transaction.id] || []
    };
  });

  data.stockLogs = logResult.data.map(log => {
    const created = new Date(log.created_at);
    return {
      date: created.getFullYear() + "-" +
        String(created.getMonth() + 1).padStart(2, "0") + "-" +
        String(created.getDate()).padStart(2, "0"),
      time: created.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }),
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
}

function saveData() {
  // Data utama disimpan di Supabase, bukan localStorage.
}

function showToast(message) {
  const toast = document.getElementById("toast");
  toast.textContent = message;
  toast.classList.add("show");

  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => {
    toast.classList.remove("show");
  }, 2600);
}

function getTodayTransactions() {
  return data.transactions.filter(item => item.date === today());
}

function getStock(stockId) {
  return data.stocks.find(item => item.id === stockId);
}

function getStockName(stockId) {
  return getStock(stockId)?.name || stockId;
}

// NAVIGASI
function openPage(pageName) {
  document.querySelectorAll(".page").forEach(page => {
    page.classList.toggle("active", page.id === pageName);
  });

  document.querySelectorAll(".nav-link").forEach(button => {
    button.classList.toggle("active", button.dataset.page === pageName);
  });

  const titles = {
    dashboard: "Dashboard",
    kasir: "Kasir",
    stok: "Stok Bahan",
    riwayat: "Riwayat Transaksi"
  };

  document.getElementById("pageTitle").textContent = titles[pageName] || "LALALA";
  document.getElementById("sidebar").classList.remove("open");

  if (pageName === "dashboard") renderDashboard();
  if (pageName === "kasir") renderMenus();
  if (pageName === "stok") renderStocks();
  if (pageName === "riwayat") renderHistory();
}

document.querySelectorAll(".nav-link").forEach(button => {
  button.addEventListener("click", () => openPage(button.dataset.page));
});

document.querySelectorAll("[data-goto]").forEach(button => {
  button.addEventListener("click", () => openPage(button.dataset.goto));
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

// DASHBOARD
function renderDashboard() {
  const transactions = getTodayTransactions();

  const revenue = transactions.reduce((sum, item) => sum + item.total, 0);
  const transfer = transactions
    .filter(item => item.payment === "Transfer")
    .reduce((sum, item) => sum + item.total, 0);

  const totalItems = transactions.reduce((sum, transaction) => {
    return sum + transaction.items.reduce((itemSum, item) => itemSum + item.qty, 0);
  }, 0);

  document.getElementById("dashRevenue").textContent = formatRupiah(revenue);
  document.getElementById("dashTransactions").textContent = transactions.length;
  document.getElementById("dashItems").textContent = totalItems;
  document.getElementById("dashTransfer").textContent = formatRupiah(transfer);

  const stockContainer = document.getElementById("dashboardStocks");

  stockContainer.innerHTML = data.stocks.map(stock => {
    const max = Math.max(stock.qty, 100);
    const percent = stock.qty <= 0 ? 0 : Math.min(100, (stock.qty / max) * 100);

    return `
      <div class="stock-mini">
        <div class="stock-mini-top">
          <h4>${escapeHTML(stock.name)}</h4>
          <strong>${stock.qty}</strong>
        </div>
        <small>${escapeHTML(stock.unit)}</small>
        <div class="stock-progress"><span style="width:${percent}%"></span></div>
      </div>
    `;
  }).join("") || "<p>Belum ada bahan stok.</p>";

  const sold = {};

  transactions.forEach(transaction => {
    transaction.items.forEach(item => {
      sold[item.name] = (sold[item.name] || 0) + item.qty;
    });
  });

  const popular = Object.entries(sold).sort((a, b) => b[1] - a[1]);

  document.getElementById("popularMenus").innerHTML = popular.length
    ? popular.slice(0, 6).map(([name, qty]) => `
        <div class="popular-item">
          <span>${escapeHTML(name)}</span>
          <strong>${qty} porsi</strong>
        </div>
      `).join("")
    : '<p style="color:#89948d;font-size:12px;padding:12px 0">Belum ada menu terjual hari ini.</p>';
}

// KASIR DAN MENU
function renderMenus() {
  const search = document.getElementById("menuSearch").value.toLowerCase();

  const menus = data.menus.filter(menu => {
    const matchSearch = menu.name.toLowerCase().includes(search);
    const matchCategory = selectedCategory === "Semua" || menu.category === selectedCategory;
    return matchSearch && matchCategory;
  });

  document.getElementById("menuGrid").innerHTML = menus.map(menu => `
    <button class="menu-card" data-menu-id="${menu.id}">
      <div class="menu-emoji">${escapeHTML(menu.emoji || "🍽️")}</div>
      <h4>${escapeHTML(menu.name)}</h4>
      <strong>${formatRupiah(menu.price)}</strong>
    </button>
  `).join("") || '<p style="color:#89948d;font-size:12px">Menu tidak ditemukan.</p>';

  document.querySelectorAll("[data-menu-id]").forEach(button => {
    button.addEventListener("click", () => addToCart(Number(button.dataset.menuId)));
  });
}

document.getElementById("menuSearch").addEventListener("input", renderMenus);

document.querySelectorAll(".filter-btn").forEach(button => {
  button.addEventListener("click", () => {
    selectedCategory = button.dataset.category;

    document.querySelectorAll(".filter-btn").forEach(item => {
      item.classList.toggle("active", item === button);
    });

    renderMenus();
  });
});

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

function renderCart() {
  const container = document.getElementById("cartItems");
  const totalQty = cart.reduce((sum, item) => sum + item.qty, 0);
  const total = cart.reduce((sum, item) => sum + item.price * item.qty, 0);

  document.getElementById("cartCount").textContent = `${totalQty} item`;
  document.getElementById("cartTotal").textContent = formatRupiah(total);

  if (!cart.length) {
    container.innerHTML = `
      <div class="empty-cart">
        <span>🛒</span>
        <p>Belum ada pesanan</p>
        <small>Pilih menu untuk memulai</small>
      </div>
    `;
    return;
  }

  container.innerHTML = cart.map(item => `
    <div class="cart-item">
      <div>
        <h4>${escapeHTML(item.name)}</h4>
        <small>${formatRupiah(item.price)} / porsi</small>
      </div>
      <div class="cart-item-right">
        <strong>${formatRupiah(item.price * item.qty)}</strong>
        <div class="quantity-control">
          <button data-minus="${item.id}">−</button>
          <span>${item.qty}</span>
          <button data-plus="${item.id}">+</button>
        </div>
      </div>
    </div>
  `).join("");

  document.querySelectorAll("[data-minus]").forEach(button => {
    button.addEventListener("click", () => changeCartQty(Number(button.dataset.minus), -1));
  });

  document.querySelectorAll("[data-plus]").forEach(button => {
    button.addEventListener("click", () => changeCartQty(Number(button.dataset.plus), 1));
  });
}

document.querySelectorAll(".payment-btn").forEach(button => {
  button.addEventListener("click", () => {
    selectedPayment = button.dataset.payment;

    document.querySelectorAll(".payment-btn").forEach(item => {
      item.classList.toggle("active", item === button);
    });
  });
});

// CEK STOK PESANAN
function checkCartStock() {
  const required = {};

  cart.forEach(item => {
    item.ingredients.forEach(ingredient => {
      required[ingredient.stock] =
        (required[ingredient.stock] || 0) + ingredient.qty * item.qty;
    });
  });

  for (const [stockId, qty] of Object.entries(required)) {
    const stock = getStock(stockId);

    if (!stock) {
      return `Bahan ${stockId} belum terdaftar di stok.`;
    }

    if (stock.qty < qty) {
      return `Stok ${stock.name} tidak cukup. Tersedia ${stock.qty} ${stock.unit}, dibutuhkan ${qty} ${stock.unit}.`;
    }
  }

  return null;
}

function deductStockFromCart(transaction) {
  transaction.items.forEach(item => {
    item.ingredients.forEach(ingredient => {
      const stock = getStock(ingredient.stock);
      if (!stock) return;

      const amount = ingredient.qty * item.qty;
      stock.qty -= amount;

      data.stockLogs.unshift({
        date: transaction.date,
        time: transaction.time,
        stockName: stock.name,
        type: "Keluar",
        qty: amount,
        note: `Penjualan ${item.name}`
      });
    });
  });
}

document.getElementById("checkoutButton").addEventListener("click", async () => {
  if (!cart.length) {
    showToast("Pilih menu terlebih dahulu.");
    return;
  }

  const tableInput = document.getElementById("tableNumber");
  const table = tableInput.value.trim();
  const customer = document.getElementById("customerName").value.trim();

  if (!table || Number(table) < 1 || Number(table) > 20) {
    showToast("Masukkan nomor meja 1 sampai 20.");
    tableInput.focus();
    return;
  }

  const stockError = checkCartStock();
  if (stockError) {
    showToast(stockError);
    return;
  }

  const total = cart.reduce((sum, item) => sum + item.price * item.qty, 0);
  const items = cart.map(item => ({
    menu_id: item.id,
    nama_menu: item.name,
    jumlah: item.qty,
    harga: item.price,
    subtotal: item.price * item.qty
  }));

  const button = document.getElementById("checkoutButton");
  button.disabled = true;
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
    document.getElementById("customerName").value = "";
    await loadRemoteData();
    showToast("Pesanan berhasil disimpan ke database!");
  } catch (error) {
    console.error("Gagal menyimpan transaksi:", error);
    showToast(error.message || "Transaksi gagal disimpan.");
  } finally {
    button.disabled = false;
  }
});

// STOK
function renderStocks() {
  const container = document.getElementById("stockGrid");

  container.innerHTML = data.stocks.map(stock => `
    <div class="stock-card">
      <div class="stock-card-top">
        <div class="stock-card-icon">📦</div>
        <small>Persediaan</small>
      </div>
      <h4>${escapeHTML(stock.name)}</h4>
      <div class="stock-number">${stock.qty}</div>
      <small>${escapeHTML(stock.unit)}</small>
      <div class="stock-card-bottom">
        <small>Stok tersedia</small>
        <button data-add-stock="${escapeHTML(stock.id)}">+ Tambah</button>
      </div>
    </div>
  `).join("");

  document.querySelectorAll("[data-add-stock]").forEach(button => {
    button.addEventListener("click", () => {
      const stock = getStock(button.dataset.addStock);
      if (!stock) return;

      const answer = prompt(`Masukkan jumlah tambahan untuk ${stock.name}:`);
      if (answer === null) return;

      const amount = Number(answer);

      if (!Number.isInteger(amount) || amount <= 0) {
        showToast("Jumlah harus berupa angka bulat lebih dari 0.");
        return;
      }

      addStock(stock.id, amount, "Penambahan stok");
    });
  });

  renderStockLogs();
  updateMenuStockOptions();
}

async function addStock(stockId, amount, note) {
  const stock = getStock(stockId);
  if (!stock) return;

  try {
    const { error: updateError } = await supabaseClient
      .from("bahan")
      .update({ stok: stock.qty + amount })
      .eq("id", Number(stockId));
    if (updateError) throw updateError;

    const { error: logError } = await supabaseClient.from("stock_logs").insert({
      bahan_id: Number(stockId),
      nama_bahan: stock.name,
      aktivitas: "Masuk",
      jumlah: amount,
      keterangan: note
    });
    if (logError) throw logError;

    await loadRemoteData();
    showToast("Stok berhasil ditambahkan.");
  } catch (error) {
    console.error("Gagal menambah stok:", error);
    showToast(error.message || "Stok gagal ditambahkan.");
  }
}

document.getElementById("addStockForm").addEventListener("submit", async event => {
  event.preventDefault();

  const name = document.getElementById("newStockName").value.trim();
  const unit = document.getElementById("newStockUnit").value.trim();
  const qty = Number(document.getElementById("newStockQty").value);

  if (!name || !unit || !Number.isFinite(qty) || qty < 0) {
    showToast("Periksa kembali data stok.");
    return;
  }

  if (data.stocks.some(stock => stock.name.toLowerCase() === name.toLowerCase())) {
    showToast("Bahan tersebut sudah tersedia.");
    return;
  }

  try {
    const { data: inserted, error } = await supabaseClient
      .from("bahan")
      .insert({ nama: name, satuan: unit, stok: qty })
      .select("id")
      .single();
    if (error) throw error;

    if (qty > 0) {
      const { error: logError } = await supabaseClient.from("stock_logs").insert({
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
    showToast(error.message || "Bahan stok gagal ditambahkan.");
  }
});

function renderStockLogs() {
  const tbody = document.getElementById("stockLogTable");

  tbody.innerHTML = data.stockLogs.slice(0, 100).map(log => `
    <tr>
      <td>${formatDate(log.date)} ${escapeHTML(log.time || "")}</td>
      <td>${escapeHTML(log.stockName)}</td>
      <td>
        <span style="color:${log.type === "Masuk" ? "#168653" : "#df8a34"};font-weight:700">
          ${escapeHTML(log.type)}
        </span>
      </td>
      <td>${log.type === "Masuk" ? "+" : "-"}${log.qty}</td>
      <td>${escapeHTML(log.note)}</td>
    </tr>
  `).join("") || '<tr><td colspan="5" class="empty-table">Belum ada riwayat stok.</td></tr>';
}

// TAMBAH MENU
function updateMenuStockOptions() {
  const select = document.getElementById("newMenuStock");

  select.innerHTML = '<option value="">Tidak menggunakan stok</option>' +
    data.stocks.map(stock => `
      <option value="${escapeHTML(stock.id)}">${escapeHTML(stock.name)} (${escapeHTML(stock.unit)})</option>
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

menuModal.addEventListener("click", event => {
  if (event.target === menuModal) {
    menuModal.classList.remove("show");
  }
});

document.getElementById("addMenuForm").addEventListener("submit", async event => {
  event.preventDefault();

  const name = document.getElementById("newMenuName").value.trim();
  const price = Number(document.getElementById("newMenuPrice").value);
  const category = document.getElementById("newMenuCategory").value;
  const stockId = document.getElementById("newMenuStock").value;
  const usage = Number(document.getElementById("newMenuUsage").value);

  if (!name || !Number.isFinite(price) || price < 0) {
    showToast("Periksa nama dan harga menu.");
    return;
  }

  if (data.menus.some(menu => menu.name.toLowerCase() === name.toLowerCase())) {
    showToast("Nama menu sudah digunakan.");
    return;
  }

  try {
    const { data: insertedMenu, error } = await supabaseClient
      .from("menu")
      .insert({ nama: name, harga: price, kategori: category, aktif: true })
      .select("id")
      .single();
    if (error) throw error;

    if (stockId && usage > 0) {
      const { error: recipeError } = await supabaseClient.from("resep_menu").insert({
        menu_id: insertedMenu.id,
        bahan_id: Number(stockId),
        jumlah: usage
      });
      if (recipeError) throw recipeError;
    }

    event.target.reset();
    document.getElementById("newMenuUsage").value = 0;
    menuModal.classList.remove("show");
    await loadRemoteData();
    showToast("Menu baru berhasil ditambahkan.");
  } catch (error) {
    console.error("Gagal menambah menu:", error);
    showToast(error.message || "Menu gagal ditambahkan.");
  }
});

// RIWAYAT TRANSAKSI
const historyDate = document.getElementById("historyDate");
historyDate.value = today();

historyDate.addEventListener("change", renderHistory);

function renderHistory() {
  const selectedDate = historyDate.value || today();

  const transactions = data.transactions.filter(item => item.date === selectedDate);

  const revenue = transactions.reduce((sum, item) => sum + item.total, 0);
  const cash = transactions
    .filter(item => item.payment === "Tunai")
    .reduce((sum, item) => sum + item.total, 0);
  const transfer = transactions
    .filter(item => item.payment === "Transfer")
    .reduce((sum, item) => sum + item.total, 0);

  document.getElementById("historyRevenue").textContent = formatRupiah(revenue);
  document.getElementById("historyCount").textContent = transactions.length;
  document.getElementById("historyCash").textContent = formatRupiah(cash);
  document.getElementById("historyTransfer").textContent = formatRupiah(transfer);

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
        <td>${escapeHTML(transaction.payment)}</td>
        <td><strong>${formatRupiah(transaction.total)}</strong></td>
      </tr>
    `;
  }).join("") || '<tr><td colspan="6" class="empty-table">Belum ada transaksi pada tanggal ini.</td></tr>';

  const isClosed = data.closedDays.includes(selectedDate);

  document.getElementById("closeDayInfo").innerHTML = `
    <div>
      <strong>${isClosed ? "Penjualan hari ini sudah diselesaikan." : "Penjualan belum diselesaikan."}</strong>
      <p style="color:#89948d;font-size:11px;margin-top:5px">
        Tanggal: ${formatDate(selectedDate)}
      </p>
    </div>
    <span style="color:${isClosed ? "#168653" : "#df8a34"};font-weight:700">
      ${isClosed ? "✓ Selesai" : "● Berjalan"}
    </span>
  `;

  document.getElementById("finishDayButton").disabled =
    selectedDate !== today() || isClosed;

  document.getElementById("finishDayButton").style.opacity =
    document.getElementById("finishDayButton").disabled ? "0.5" : "1";
}

document.getElementById("finishDayButton").addEventListener("click", async () => {
  const currentDate = today();

  if (data.closedDays.includes(currentDate)) {
    showToast("Penjualan hari ini sudah diselesaikan.");
    return;
  }

  const transactions = data.transactions.filter(item => item.date === currentDate);
  const revenue = transactions.reduce((sum, item) => sum + item.total, 0);
  const confirmed = confirm(
    `Selesaikan penjualan hari ini?\\n\\n` +
    `Tanggal: ${formatDate(currentDate)}\\n` +
    `Transaksi: ${transactions.length}\\n` +
    `Pendapatan: ${formatRupiah(revenue)}`
  );
  if (!confirmed) return;

  try {
    const { error } = await supabaseClient.from("closed_days").insert({ tanggal: currentDate });
    if (error) throw error;
    await loadRemoteData();
    showToast("Penjualan hari ini berhasil diselesaikan.");
  } catch (error) {
    console.error("Gagal menyelesaikan penjualan:", error);
    showToast(error.message || "Gagal menyelesaikan penjualan.");
  }
});

// JALANKAN APLIKASI
async function initializeApp() {
  try {
    await loadRemoteData();

    if (realtimeChannel) {
      await supabaseClient.removeChannel(realtimeChannel);
    }
    realtimeChannel = supabaseClient
      .channel("lalala-database-changes")
      .on("postgres_changes", { event: "*", schema: "public" }, async () => {
        try {
          await loadRemoteData();
        } catch (error) {
          console.error("Gagal menyegarkan data:", error);
        }
      })
      .subscribe();
  } catch (error) {
    console.error("Gagal menghubungkan ke Supabase:", error);
    showToast("Database belum terhubung: " + (error.message || "periksa koneksi"));
  }
}

initializeApp();
