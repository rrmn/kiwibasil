// Fictional sample business for the end-to-end test and the store screenshots.
// Runs inside an extension page: imports the extension's own db module and
// fills IndexedDB. Every name, email and phone number here is made up.
async ({ seedNotice }) => {
    const db = await import('/lib/db.js');

    let seed = 20261119;
    const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    const pick = (a) => a[Math.floor(rnd() * a.length)];
    const pad = (n) => String(n).padStart(2, '0');
    const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const money = (v) => Math.round(v * 100) / 100;

    const now = Date.now();
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
    const from = addDays(today, -183);
    const apptTo = addDays(today, 30);

    // ---- company, staff, services --------------------------------------------
    const company = {
        cid: 48213,
        companyName: 'Clover & Comb Studio',
        website: 'cloverandcomb.example',
        countryCode: 'US',
        currencyCode: 'USD',
        timezone: 'America/Chicago',
        locations: [
            { id: 1, name: 'Clover & Comb, Main Street', bookingAppAlias: null, addressLine1: '214 Main Street', addressLine2: null, city: 'Springfield', state: 'IL', zip: '62701', country: 'US', phone: '(217) 555-0142', email: null, timezone: 'America/Chicago', serviceTaxPct: '0', productTaxPct: '6.25', virtual: false, createdAt: '2021-03-01T15:00:00Z' },
            { id: 2, name: 'Clover & Comb, Riverside', bookingAppAlias: null, addressLine1: '88 River Road', addressLine2: null, city: 'Springfield', state: 'IL', zip: '62704', country: 'US', phone: '(217) 555-0187', email: null, timezone: 'America/Chicago', serviceTaxPct: '0', productTaxPct: '6.25', virtual: false, createdAt: '2023-06-12T15:00:00Z' },
        ],
        staffIdsByLocationId: { '1': [101, 102, 103], '2': [104, 105] },
        phoneNumbers: [],
        features: {},
        otherPaymentSubMethods: ['Venmo'],
        saleTipPercents: ['18', '20', '25'],
        fetchedAt: now,
    };

    const staffList = [
        { id: 101, firstName: 'Ava', lastName: 'Nguyen', loc: 1 },
        { id: 102, firstName: 'Marcus', lastName: 'Bell', loc: 1 },
        { id: 103, firstName: 'Priya', lastName: 'Shah', loc: 1 },
        { id: 104, firstName: 'Lena', lastName: 'Fischer', loc: 2 },
        { id: 105, firstName: 'Tomás', lastName: 'Rivera', loc: 2 },
    ];
    const staffName = (id) => { const s = staffList.find((x) => x.id === id); return s ? `${s.firstName} ${s.lastName}` : `Staff ${id}`; };
    const staffResp = {
        staffById: Object.fromEntries(staffList.map((s) => [String(s.id), { id: s.id, firstName: s.firstName, lastName: s.lastName }])),
        staffIdList: staffList.map((s) => s.id),
        listMetadata: { archivedStaffIdsByLocationId: {} },
    };

    const categories = { 11: 'Haircuts', 12: 'Color', 13: 'Styling', 14: 'Brows' };
    const services = [
        { id: 201, name: "Women's haircut", price: 85, cat: 11, mins: 60, w: 5 },
        { id: 202, name: "Men's haircut", price: 45, cat: 11, mins: 30, w: 4 },
        { id: 203, name: 'Single process color', price: 125, cat: 12, mins: 90, w: 3 },
        { id: 204, name: 'Balayage', price: 245, cat: 12, mins: 180, w: 2 },
        { id: 205, name: 'Blowout', price: 55, cat: 13, mins: 45, w: 3 },
        { id: 206, name: 'Gloss treatment', price: 65, cat: 12, mins: 45, w: 2 },
        { id: 207, name: 'Brow shaping', price: 30, cat: 14, mins: 20, w: 2 },
    ];
    const weighted = services.flatMap((s) => Array(s.w).fill(s));
    const products = [
        { id: 301, name: 'Repair shampoo', price: 28 },
        { id: 302, name: 'Shine serum', price: 34 },
        { id: 303, name: 'Texture spray', price: 26 },
    ];
    const catalog = {
        servicesById: Object.fromEntries(services.map((s) => [String(s.id), { id: s.id, name: s.name, serviceCategoryId: s.cat }])),
        serviceCategoriesById: Object.fromEntries(Object.entries(categories).map(([id, name]) => [id, { id: Number(id), name }])),
        fetchedAt: now,
    };

    // ---- clients ----------------------------------------------------------------
    const first = ['Maya', 'Hannah', 'Olivia', 'Sofia', 'Chloe', 'Nora', 'Isla', 'Zoe', 'Ruby', 'Leah', 'Daniel', 'Ethan', 'Noah', 'Owen', 'Caleb', 'Iris', 'June', 'Elena', 'Clara', 'Jade'];
    const last = ['Lopez', 'Becker', 'Kim', 'Patel', 'Morgan', 'Russo', 'Hughes', 'Novak', 'Silva', 'Brooks', 'Reyes', 'Larsen', 'Moreau', 'Cohen', 'Tanaka'];
    const clients = [];
    for (let i = 0; i < 64; i++) {
        const f = pick(first), l = pick(last);
        clients.push({
            id: 3000 + i, _id: String(3000 + i), firstName: f, lastName: l,
            email: `${f}.${l}${i}@example.com`.toLowerCase(), phone: `(217) 555-01${pad(i % 100)}`,
            createdAt: '2024-01-15T16:00:00Z',
        });
    }
    const clientRef = (c) => ({ id: c.id, firstName: c.firstName, lastName: c.lastName, email: c.email, phone: c.phone });

    // ---- appointments + sales -------------------------------------------------------
    const appts = [];
    const sales = [];
    let apptId = 610000, saleId = 920000, lineId = 1, payId = 1, txId = 1;
    const sale = (o) => {
        const d = o.saleDate;
        const txs = {};
        for (const p of o.payments) {
            txs[String(txId)] = { transactionId: txId, salePaymentId: p.id, createdAt: `${d}T18:00:00Z`, transactionType: 'Payment', amount: p.amount, method: p.paymentMethod, channel: 'InPerson' };
            txId++;
        }
        for (const r of o.refunds ?? []) {
            txs[String(txId)] = { transactionId: txId, createdAt: `${d}T19:00:00Z`, transactionType: 'Refund', amount: -r.total, method: 'Card', refundId: r.id };
            txId++;
        }
        const paid = o.payments.reduce((s, p) => s + p.amount, 0);
        return {
            _id: String(o.id),
            saleData: {
                sale: {
                    id: o.id, saleDate: `${d}T${o.time ?? '14:00:00'}`, createdAt: `${d}T17:00:00Z`,
                    closedAt: o.open ? null : `${d}T18:05:00Z`, total: money(o.total), locationId: o.locationId,
                    client: o.client ? { id: o.client.id, firstName: o.client.firstName, lastName: o.client.lastName } : null,
                    appointmentIds: o.appointmentId ? [o.appointmentId] : [], notes: null, hasUnpaidBalance: !!o.open,
                },
                lines: { list: o.lines },
                payments: { list: o.payments, paymentTotal: money(paid) },
                gratuities: { gratuityTotal: money((o.tips ?? []).reduce((s, t) => s + t.amount, 0)), list: o.tips ?? [] },
                refunds: o.refunds ?? [],
                saleTransactions: { byId: txs },
                associatedStaffNamesById: Object.fromEntries(staffList.map((s) => [String(s.id), staffName(s.id)])),
                associatedGiftCardsById: o.giftCards ?? {},
                remainingBalance: o.open ? money(o.total - paid) : 0,
            },
        };
    };

    const giftCards = [];
    for (let day = new Date(from); day <= apptTo; day = addDays(day, 1)) {
        const dow = day.getDay();
        if (dow === 0 || dow === 1) continue; // closed Sunday and Monday
        const date = ymd(day);
        const past = day < today;
        const isToday = date === ymd(today);
        const monthBoost = 1 + (day.getMonth() === 10 || day.getMonth() === 11 ? 0.25 : 0) + (day - from) / (apptTo - from) * 0.3;
        const count = Math.round((5 + rnd() * 4) * monthBoost);
        for (let k = 0; k < count; k++) {
            const staff = pick(staffList);
            const client = pick(clients);
            const svc1 = pick(weighted);
            const parts = [svc1];
            if (rnd() < 0.25) parts.push(pick(weighted.filter((s) => s.id !== svc1.id)));
            const hour = 9 + Math.floor(rnd() * 9);
            const minute = pick([0, 15, 30, 45]);
            const start = `${date}T${pad(hour)}:${pad(minute)}:00`;
            let status = past ? 'Completed' : isToday ? (hour < 13 ? 'Completed' : 'Confirmed') : 'Confirmed';
            if (past) { const r = rnd(); if (r < 0.06) status = 'Cancelled'; else if (r < 0.085) status = 'NoShow'; }
            const id = apptId++;
            let cursor = hour * 60 + minute;
            const apptParts = parts.map((s) => {
                const ps = cursor; cursor += s.mins;
                return { serviceId: s.id, staffId: staff.id, durationInMins: s.mins, price: s.price, startAtLocal: `${date}T${pad(Math.floor(ps / 60))}:${pad(ps % 60)}:00`, endAtLocal: `${date}T${pad(Math.floor(cursor / 60) % 24)}:${pad(cursor % 60)}:00` };
            });
            const total = parts.reduce((s, p) => s + p.price, 0);
            const appt = {
                id, _id: String(id), _appointmentId: id, startAtLocal: start, workflowStatus: status,
                locationId: staff.loc, client: clientRef(client), appointmentParts: apptParts, totalPrice: total,
                createdAt: `${date}T08:00:00Z`, _apiSources: ['appointments.byId'],
                _fetchedViaStaffIds: [staff.id], _fetchedViaStaffNames: [staffName(staff.id)],
                _fetchStartDates: [ymd(from)], _fetchEndDatesInclusive: [ymd(apptTo)],
            };
            if (status === 'Completed') {
                const sid = saleId++;
                appt.saleId = sid;
                const lines = parts.map((s) => ({ id: lineId++, type: 'Service', serviceId: s.id, name: s.name, staffId: staff.id, price: s.price, appointmentId: id }));
                let retail = 0;
                if (rnd() < 0.22) {
                    const pr = pick(products);
                    lines.push({ id: lineId++, type: 'Product', productId: pr.id, name: pr.name, unitPrice: pr.price, quantity: 1, totalPrice: pr.price, staffId: staff.id });
                    retail = pr.price;
                }
                const tip = rnd() < 0.85 ? money(total * (0.18 + rnd() * 0.07)) : 0;
                const tips = tip > 0 ? [{ id: lineId++, staffId: staff.id, amount: tip }] : [];
                const grand = money(total + retail + tip);
                const open = isToday && k === 0;
                const method = rnd() < 0.82 ? 'Card' : rnd() < 0.6 ? 'Cash' : 'Other';
                const payments = open ? [] : [{ id: payId++, salePaymentType: 'Payment', paymentMethod: method, amount: grand, completed: true, cardBrand: method === 'Card' ? pick(['Visa', 'Mastercard', 'Amex']) : null, last4: method === 'Card' ? String(1000 + Math.floor(rnd() * 9000)) : null, otherSubMethod: method === 'Other' ? 'Venmo' : null }];
                const refunds = !open && rnd() < 0.01 ? [{ id: lineId++, total: money(svc1.price * 0.5), refundDate: `${date}T19:00:00Z` }] : [];
                sales.push(sale({ id: sid, saleDate: date, time: `${pad(hour)}:${pad(minute)}:00`, total: grand, locationId: staff.loc, client, lines, payments, tips, refunds, open, appointmentId: id }));
            }
            appts.push(appt);
        }
        // Gift cards sold over the counter, about one a week.
        if (past && rnd() < 0.18) {
            const sid = saleId++;
            const buyer = pick(clients);
            const cardId = 7001 + giftCards.length;
            const amount = pick([50, 75, 100, 150]);
            const number = `GC-${4100 + giftCards.length}`;
            const redeemed = rnd() < 0.5 ? money(amount * (0.3 + rnd() * 0.7)) : 0;
            giftCards.push({ cardId, number, amount, redeemed });
            sales.push(sale({
                id: sid, saleDate: date, time: '12:30:00', total: amount, locationId: 1, client: buyer,
                lines: [{ id: lineId++, type: 'GiftCard', giftCardId: cardId, giftCardNumber: number, amount, finalPrice: amount, soldByStaffId: 101, ownerClientId: buyer.id }],
                payments: [{ id: payId++, salePaymentType: 'Payment', paymentMethod: 'Card', amount, completed: true, cardBrand: 'Visa', last4: '4242' }],
                giftCards: { [String(cardId)]: { id: cardId, number, balanceAmount: money(amount - redeemed) } },
            }));
        }
    }

    // ---- write -----------------------------------------------------------------------
    await db.setStaff(staffResp);
    await db.setMeta('companyInfo', company);
    await db.setMeta('serviceCatalog', catalog);
    await db.putClients(clients);
    await db.putAppointmentsMerged(appts);
    for (const s of sales) await db.putSale(s);
    const settings = await db.getSettings();
    await db.saveSettings({ ...settings, appointmentFrom: ymd(from), appointmentTo: ymd(apptTo), saleFrom: ymd(from), saleTo: ymd(today), locationIds: [1, 2], locationsCustomized: false });
    await db.setMeta('defaultsApplied', { at: ymd(today) });
    const ended = now - 2 * 3600_000;
    await db.saveJob({
        id: 'sample-run', status: 'done', startedAt: new Date(ended - 25 * 60_000).toISOString(),
        steps: { appointments: true, sales: true }, phase: 'done',
        appointmentFrom: ymd(from), appointmentTo: ymd(apptTo), saleFrom: ymd(from), saleTo: ymd(today),
        staffIds: staffList.map((s) => s.id), staffIndex: staffList.length, cursorEpoch: 0, preferredDays: 366,
        indexCursorEpoch: 0, indexPage: 1, saleIds: [], detailIds: [], detailIndex: 0,
        clientsPage: 1, clientsTotal: clients.length, failedSaleIds: [], failedWindows: [],
        stats: { windows: 10, appointmentObjects: appts.length, salesFetched: sales.length, clientsFetched: clients.length },
        startedAtEpoch: ended - 25 * 60_000, endedAtEpoch: ended,
    });
    await db.setMeta('lastSync', { at: new Date(ended).toISOString(), steps: { appointments: true, sales: true } });
    if (seedNotice) await chrome.storage.local.set({ 'mm-data-notice-seen': 1 });
    return { appointments: appts.length, sales: sales.length, clients: clients.length, giftCards: giftCards.length };
}
