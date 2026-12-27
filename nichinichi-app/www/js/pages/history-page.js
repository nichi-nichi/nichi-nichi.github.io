import { SearchBar } from '../components/search-bar.js';

export const HistoryPage = {
    components: { SearchBar },
    template: `
    <section class="relative space-y-4 py-4 animate-in fade-in pb-32 min-h-[60dvh] overflow-x-hidden" @mouseup="handleTouchEnd">
        <!-- 搜尋與篩選列 Component -->
        <search-bar v-model="localFilter" v-show="!isSelectionMode"></search-bar>

        <!-- 多選模式標題 (取代搜尋列) -->
        <div v-show="isSelectionMode" class="flex items-center justify-between px-4 py-3 bg-white rounded-2xl border border-bdr-outline animate-in slide-in-from-top-4 duration-300">
            <div class="flex items-center space-x-3">
                <button @click="cancelSelection" class="text-[11px] font-medium text-txt-secondary hover:text-txt-primary bg-bg-subtle px-3 py-1 rounded-full transition-all active:scale-95">
                    取消
                </button>
                <div class="w-px h-3 bg-bdr-outline"></div>
                <span class="text-xs font-medium text-txt-primary">已選取 {{ selectedIds.length }} 筆資料</span>
            </div>
            <div class="flex items-center space-x-1">
                <button @click="toggleSelectAll" class="text-[10px] text-txt-secondary tracking-widest hover:text-txt-primary transition-colors uppercase px-2">
                    {{ allVisibleSelected ? '取消全選' : '全選' }}
                </button>
                <template v-if="selectedIds.length > 0">
                    <div class="w-px h-3 bg-bdr-outline"></div>
                    <button @click="deleteSelectedItems" class="flex items-center space-x-1 text-txt-secondary hover:text-txt-primary transition-all active:scale-95 px-2">
                        <span class="material-symbols-rounded text-base">delete</span>
                        <span class="text-[10px] font-bold">刪除</span>
                    </button>
                </template>
            </div>
        </div>

        <!-- 分組顯示列表 -->
        <div v-if="filteredGroupedTransactions.length === 0" class="text-center py-20">
            <span class="text-xs text-txt-secondary">沒有符合的紀錄</span>
        </div>

        <div v-else v-for="(group, dateKey) in filteredGroupedTransactions" :key="dateKey" class="space-y-3">
             <div class="py-2 mb-2">
                 <span @click="handleMonthClick(group.month)" class="text-[10px] font-medium px-2 py-1 rounded-full ml-4 shadow-sm transition-colors"
                       :class="monthPillClass(group.month)">{{ formatMonth(group.month) }}</span>
             </div>
             
             <div v-for="item in group.items" :key="item.id" 
                  @click="handleItemClick(item, $event)"
                  @touchstart="handleTouchStart(item, $event)"
                  @touchend="handleTouchEnd"
                  @touchmove="handleTouchMove"
                  @mousedown="handleMouseDown(item)"
                  @mouseenter="handleMouseEnter(item)"
                  @mouseleave="handleMouseLeave"
                  @touchcancel="handleTouchEnd"
                  :data-tx-id="item.id"
                  class="bg-white p-5 rounded-[1.8rem] muji-shadow flex justify-between items-center active:scale-[0.98] transition-all relative overflow-hidden"
                  :class="{ 'ring-2 ring-gray-100 bg-gray-50/30': isSelected(item.id) }">
                
                <!-- 選取勾選圓圈：多選模式下從這裡按住滑動，可以連續選取滑過的紀錄；卡片本體保留給捲動 -->
                <div v-if="isSelectionMode" class="mr-2 -ml-2 -my-3 py-3 px-2 animate-in fade-in duration-200 shrink-0 cursor-pointer" style="touch-action: none"
                     @touchstart.stop="handleBrushStart(item, $event)" @touchmove.stop="handleBrushMove">
                    <div class="w-5 h-5 rounded-full border border-bdr-outline flex items-center justify-center transition-colors"
                         :class="isSelected(item.id) ? 'bg-gray-700 border-gray-700' : 'bg-white'">
                        <span v-if="isSelected(item.id)" class="material-symbols-rounded text-white text-[10px]">check</span>
                    </div>
                </div>

                <div class="flex items-center space-x-4 flex-1 min-w-0 mr-2">
                    <div class="w-11 h-11 bg-bg-subtle rounded-full flex items-center justify-center shrink-0">
                        <span class="material-symbols-rounded text-txt-secondary text-xl">{{ getIcon(item.categoryId) }}</span>
                    </div>
                    <div class="flex flex-col min-w-0">
                        <span class="text-sm font-medium text-txt-primary truncate block">{{ item.name }}</span>
                        <div class="flex flex-wrap items-center gap-x-2 mt-0.5 text-[9px]">
                            <span class="text-txt-secondary whitespace-nowrap flex items-center gap-1">
                                {{ item.spendDate.split('T')[0] }} · 
                                <span class="material-symbols-rounded text-[10px]">{{ getPaymentIcon(item.paymentMethod) }}</span>
                                {{ getPaymentName(item.paymentMethod) }}
                            </span>
                            <span v-if="getFriendName(item.payer) !== '我' && item.type === '支出'" class="bg-bg-subtle text-txt-secondary px-1.5 rounded whitespace-nowrap">{{ getFriendName(item.payer) }} 付款</span>
                            <span v-if="item.type === '收款'" class="bg-bg-subtle text-txt-secondary px-1.5 rounded whitespace-nowrap">{{ getFriendName(item.friendName) }} 還款</span>
                            <span v-if="item.projectId" class="text-txt-secondary truncate max-w-[80px]">{{ getProjectName(item.projectId) }}</span>
                        </div>
                    </div>
                </div>
                <div class="text-right shrink-0">
                    <p class="text-sm font-medium" :class="getSignClass(item.type)">
                        {{ getSign(item.type) }} {{ getSymbol(item.currency) }} {{ formatNumber(getConvertedDisplayAmount(item)) }}
                    </p>
                    <div v-if="item.debtAmount !== 0" class="text-[8px] mt-0.5 font-medium" :class="item.debtAmount > 0 ? 'text-txt-secondary' : 'text-danger'">
                        {{ item.debtAmount > 0 ? '債權 +' : '債務 ' }} {{ getSymbol(item.currency) }} {{ formatNumber(getConvertedDebtAmount(item)) }}
                    </div>
                </div>
            </div>
        </div>

    </section>
    `,
    props: ['transactions', 'categories', 'paymentMethods', 'projects', 'fxRate', 'friends', 'currentUser'],
    emits: ['edit-item', 'update-filter', 'delete-multiple'],
    inject: ['dialog'],
    data() {
        return {
            localFilter: { keyword: '', mode: 'all' },
            isSelectionMode: false,
            selectedIds: [],
            pressTimer: null,
            startX: 0,
            startY: 0,
            isEnteringMode: false, // 保護 Flag: 防止長按放手時的點擊事件
            // 按住滑過連續選
            brushActive: false,
            brushSelect: true,   // 這次滑動是「選起」還是「取消」
            lastBrushId: null,
            justBrushed: false,  // 滑動結束後吃掉緊接的 click
            scrollDir: 0,
            scrollRaf: null,
            lastPoint: { x: 0, y: 0 }
        };
    },
    computed: {
        allVisibleSelected() {
            return this.transactions.length > 0 && this.transactions.every(t => this.selectedIds.includes(t.id));
        },
        filteredGroupedTransactions() {
            const groups = {};
            this.transactions.forEach(t => {
                const date = t.spendDate || '';
                const monthKey = date.slice(0, 7);
                if (!groups[monthKey]) groups[monthKey] = [];
                groups[monthKey].push(t);
            });
            return Object.keys(groups).sort((a, b) => b.localeCompare(a)).map(key => ({
                month: key,
                items: groups[key].sort((a, b) => b.spendDate.localeCompare(a.spendDate))
            }));
        }
    },
    watch: {
        localFilter: {
            handler(newVal) {
                this.$emit('update-filter', newVal);
            },
            deep: true
        }
    },
    methods: {
        handleTouchStart(item, e) {
            this.startX = e.touches[0].clientX;
            this.startY = e.touches[0].clientY;
            if (this.isSelectionMode) return;
            this.pressTimer = setTimeout(() => {
                this.enterSelectionMode(item);
            }, 600);
        },
        handleTouchEnd() {
            clearTimeout(this.pressTimer);
            this.endBrush();
        },
        handleTouchMove(e) {
            const x = e.touches[0].clientX;
            const y = e.touches[0].clientY;
            const deltaX = Math.abs(x - this.startX);
            const deltaY = Math.abs(y - this.startY);
            if (deltaX > 10 || deltaY > 10) {
                clearTimeout(this.pressTimer);
            }
        },
        // 手指按在勾選圈上：馬上開始滑選，移動時沿路套用
        handleBrushStart(item, e) {
            this.startX = e.touches[0].clientX;
            this.startY = e.touches[0].clientY;
            this.startBrush(item);
        },
        handleBrushMove(e) {
            if (!this.brushActive) return;
            const t = e.touches[0];
            this.brushAt(t.clientX, t.clientY);
        },
        handleMouseDown(item) {
            if (this.isSelectionMode) {
                this.startBrush(item);
                return;
            }
            this.pressTimer = setTimeout(() => {
                this.enterSelectionMode(item);
            }, 600);
        },
        handleMouseEnter(item) {
            if (this.brushActive && item.id !== this.lastBrushId) this.applyBrush(item.id);
        },
        handleMouseLeave() {
            clearTimeout(this.pressTimer);
        },
        handleItemClick(item, e) {
            if (this.isEnteringMode) {
                this.isEnteringMode = false;
                return;
            }
            if (this.isSelectionMode) {
                // 滑動結束後瀏覽器補的 click：手指有移動過，或滑鼠剛拖過，就不算點擊
                const moved = e && (Math.abs(e.clientX - this.startX) > 10 || Math.abs(e.clientY - this.startY) > 10);
                if (moved || this.justBrushed) {
                    this.justBrushed = false;
                    return;
                }
            }
            if (this.isSelectionMode) {
                this.toggleSelection(item.id);
            } else {
                this.$emit('edit-item', item);
            }
        },
        enterSelectionMode(item) {
            this.isSelectionMode = true;
            this.isEnteringMode = true; // 設置 Flag
            this.selectedIds = [item.id];
            if (window.navigator && window.navigator.vibrate) {
                window.navigator.vibrate(50);
            }
        },
        toggleSelection(id) {
            const idx = this.selectedIds.indexOf(id);
            if (idx === -1) {
                this.selectedIds.push(id);
            } else {
                this.selectedIds.splice(idx, 1);
            }
        },
        isSelected(id) {
            return this.selectedIds.includes(id);
        },
        // --- 月份膠囊：多選模式下點一下，全選／取消該月 ---
        handleMonthClick(month) {
            if (!this.isSelectionMode) return;
            const group = this.filteredGroupedTransactions.find(g => g.month === month);
            if (!group) return;
            const select = !group.items.every(t => this.isSelected(t.id));
            group.items.forEach(t => this.setSelected(t.id, select));
        },
        monthPillClass(month) {
            if (!this.isSelectionMode) return 'text-txt-secondary bg-bg-subtle';
            const group = this.filteredGroupedTransactions.find(g => g.month === month);
            const picked = group ? group.items.filter(t => this.isSelected(t.id)).length : 0;
            if (group && picked === group.items.length) return 'bg-gray-700 text-white cursor-pointer';
            if (picked > 0) return 'text-txt-secondary bg-bg-subtle ring-1 ring-gray-700 cursor-pointer';
            return 'text-txt-secondary bg-bg-subtle cursor-pointer';
        },
        // --- 按住滑過連續選 ---
        setSelected(id, select) {
            const idx = this.selectedIds.indexOf(id);
            if (select && idx === -1) this.selectedIds.push(id);
            else if (!select && idx !== -1) this.selectedIds.splice(idx, 1);
        },
        startBrush(item) {
            // 從「已選取」的那筆開始滑，就一路取消；否則一路選起
            this.brushSelect = !this.isSelected(item.id);
            this.brushActive = true;
            this.lastBrushId = null;
            this.applyBrush(item.id);
            if (window.navigator && window.navigator.vibrate) window.navigator.vibrate(30);
        },
        applyBrush(id) {
            this.lastBrushId = id;
            this.setSelected(id, this.brushSelect);
        },
        brushAt(x, y) {
            this.lastPoint = { x, y };

            // 滑到畫面上下緣就自動捲動；此時手指多半壓在底部導覽列與 + 按鈕上，判斷點往內縮到它們上方
            const edge = 70;
            const dir = y > window.innerHeight - edge ? 1 : (y < edge ? -1 : 0);
            const hitY = dir > 0 ? Math.min(y, window.innerHeight - 130) : (dir < 0 ? Math.max(y, edge + 20) : y);
            const el = document.elementFromPoint(x, hitY);
            const row = el && el.closest ? el.closest('[data-tx-id]') : null;
            const id = row ? row.getAttribute('data-tx-id') : null;
            if (id && id !== this.lastBrushId) this.applyBrush(id);

            if (dir !== this.scrollDir) {
                this.scrollDir = dir;
                if (dir !== 0 && !this.scrollRaf) this.scrollRaf = requestAnimationFrame(this.autoScrollStep);
            }
        },
        autoScrollStep() {
            this.scrollRaf = null;
            if (!this.brushActive || this.scrollDir === 0) return;
            window.scrollBy(0, this.scrollDir * 12);
            this.brushAt(this.lastPoint.x, this.lastPoint.y);
            this.scrollRaf = requestAnimationFrame(this.autoScrollStep);
        },
        endBrush() {
            if (this.brushActive) {
                this.brushActive = false;
                // 滑動結束後瀏覽器仍會補一個 click，吃掉它才不會把最後一筆又切回去
                this.justBrushed = true;
                setTimeout(() => { this.justBrushed = false; }, 0);
            }
            this.scrollDir = 0;
            if (this.scrollRaf) {
                cancelAnimationFrame(this.scrollRaf);
                this.scrollRaf = null;
            }
        },
        cancelSelection() {
            this.isSelectionMode = false;
            this.selectedIds = [];
            this.isEnteringMode = false;
            this.endBrush();
        },
        toggleSelectAll() {
            if (this.allVisibleSelected) {
                this.selectedIds = [];
            } else {
                this.selectedIds = this.transactions.map(t => t.id);
            }
        },
        async deleteSelectedItems() {
            if (this.selectedIds.length === 0) return;
            const count = this.selectedIds.length;
            const confirmed = await this.dialog.confirm(`確定要刪除這 ${count} 筆紀錄嗎？\n此動作無法復原。`, {
                confirmText: '批次刪除',
                isDanger: true
            });

            if (confirmed) {
                this.$emit('delete-multiple', [...this.selectedIds]);
                this.cancelSelection();
            }
        },
        getPaymentName(id) { const pm = this.paymentMethods.find(p => p.id === id); return pm ? pm.name : id; },
        getPaymentIcon(id) { const pm = this.paymentMethods.find(p => p.id === id); return pm ? (pm.icon || 'payments') : 'payments'; },
        getProjectName(id) {
            if (!this.projects) return '';
            const p = this.projects.find(proj => proj.id === id);
            return p ? p.name : '';
        },
        getFriendName(idOrName) {
            if (idOrName === '我') return '我';
            if (!idOrName) return '';

            // 1. Check if it's the current user
            if (this.currentUser && idOrName === this.currentUser.uid) return '我';

            const list = (this.friends || []);
            const f = list.find(x => x.id === idOrName || x.uid === idOrName || x.name === idOrName);
            if (f) return f.name;

            // Fallback for long UI-unfriendly IDs
            if (idOrName.length > 20 || idOrName.includes('_')) return '朋友';
            return idOrName;
        },
        getIcon(id) {
            const cat = this.categories.find(c => c.id === id);
            return cat ? cat.icon : 'payments';
        },
        formatNumber(num) { return new Intl.NumberFormat().format(Math.round(num || 0)); },
        getSign(type) { return type === '支出' ? '-' : '+'; },
        getSignClass(type) { return type === '支出' ? 'text-txt-primary' : 'text-txt-secondary'; },
        getSymbol(currency) { return currency === 'JPY' ? '¥' : '$'; },
        formatMonth(ym) {
            if (!ym) return '未知日期';
            const parts = ym.split('-');
            return parts[0] + '年' + parts[1] + '月';
        },
        getConvertedDisplayAmount(item) {
            if (item.type === '收款') {
                return (item.amount !== undefined && item.amount !== null) ? Number(item.amount) : 0;
            } else {
                return Number(item.personalShare || 0);
            }
        },
        getConvertedDebtAmount(item) {
            return Math.abs(item.debtAmount || 0);
        }
    }
};
