export default class Store {
    private storageKey = "User-Authentication";

    // Store data
    store(value: string): void {
        sessionStorage.setItem(this.storageKey, value);
    }

    // Retrieve data
    get(): string | null {
        return sessionStorage.getItem(this.storageKey);
    }

    // Check whether data exists
    exists(): boolean {
        return sessionStorage.getItem(this.storageKey) !== null;
    }

    // Update data
    update(value: string): void {
        this.store(value);
    }

    // Remove stored data
    remove(): void {
        sessionStorage.removeItem(this.storageKey);
    }

    // Clear all local storage
    clear(): void {
        sessionStorage.clear();
    }
}
