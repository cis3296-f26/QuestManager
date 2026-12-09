// Private cloud saves are independent of opt-in community publication.
export class CloudProgressSync {
    constructor({ progress, onChange = () => {}, loadClient = () => import("../../main/users/supabaseClient.js") }) {
        Object.assign(this, { progress, onChange, loadClient });
        this.generation = 0;
        this.state = "guest";
        this.dirty = 0;
        progress.subscribe(() => { this.dirty++; void this.sync(); });
    }

    setUser(userId) {
        this.userId = userId || null;
        this.generation++;
        this.pending = null;
        this.dirty = 0;
        this.update(userId ? "pending" : "guest");
        // Auth callbacks must finish before making Supabase auth/RPC calls.
        const generation = this.generation;
        setTimeout(() => { if (generation === this.generation) void this.sync(); }, 0);
    }

    update(state) { this.state = state; this.onChange(state); }

    sync() {
        if (!this.userId || this.userId !== this.progress.userId) return Promise.resolve(false);
        if (this.pending) return this.pending;
        const userId = this.userId, generation = this.generation;
        const current = () => generation === this.generation && userId === this.progress.userId;
        this.pending = this.run(userId, current).finally(() => { if (current()) this.pending = null; });
        return this.pending;
    }

    async run(userId, current) {
        try {
            this.update("syncing");
            const { supabase } = await this.loadClient();
            do {
                const dirty = this.dirty;
                const { data: session, error } = await supabase.auth.getSession();
                if (!current() || error || session.session?.user?.id !== userId) throw new Error("Account changed");
                this.progress.mergeStoredProgress();
                const { data, error: rpcError } = await supabase.rpc("qm_adventure_sync", {
                    p_expected_user: userId, p_progress: this.progress.snapshot()
                });
                if (!current()) return false;
                if (rpcError) throw rpcError;
                if (data?.version !== 1 || !data.levels || typeof data.levels !== "object" || Array.isArray(data.levels))
                    throw new Error("Invalid cloud save");
                // Include completions and other-tab saves made while the request was in flight.
                this.progress.mergeStoredProgress();
                this.progress.mergeProgress(data);
                this.progress.persist(false);
                const fingerprint = value => JSON.stringify(Object.entries(value.levels).map(([id, record]) =>
                    [id, [...record.coinIds].sort(), record.bestTimeMs ?? null, record.coinRevision ?? 0]));
                if (dirty === this.dirty && fingerprint(this.progress.snapshot()) === fingerprint(this.progress.sanitize(data))) break;
            } while (current());
            if (!current()) return false;
            this.update("synced");
            return true;
        } catch {
            if (current()) this.update("offline");
            return false; // Browser saves survive; online/focus/manual retry uploads them later.
        }
    }
}

export function cloudSaveMessage(sync, persistent) {
    if (!sync.userId) return "Sign in to save adventure progress across devices. Guest progress is temporary.";
    if (sync.state === "synced") return "Adventure progress synced to your account across devices.";
    if (sync.state === "pending" || sync.state === "syncing") return "Syncing adventure progress…";
    return persistent ? "Cloud save unavailable. Progress is saved on this browser; retry when connected."
        : "Cloud save unavailable and browser storage is unavailable. Keep this page open and retry saving.";
}
