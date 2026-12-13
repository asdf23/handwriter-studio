// Writes are ordered; failure stops advancement until an explicit retry succeeds.
export class SaveQueue<T> {
  private tail: Promise<void> = Promise.resolve();
  private failure: unknown = null;
  constructor(private write: (value: T) => Promise<void>) {}
  save(value: T): Promise<void> {
    const pending = this.tail.then(async () => {
      if (this.failure) throw this.failure;
      try { await this.write(value); } catch(error) { this.failure=error; throw error; }
    });
    this.tail=pending.catch(()=>{});
    return pending;
  }
  async retry(value: T): Promise<void> {
    await this.tail; this.failure=null; await this.save(value);
  }
}
