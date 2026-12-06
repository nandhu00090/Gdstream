// Clock and gesture samples are read synchronously by player callbacks.
// React subscribes only in the small views that display each value.
export class PlayerValue<T> {
  constructor(public current: T) {}
  private listeners = new Set<() => void>();
  snapshot = () => this.current;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  set(value: T) {
    if (this.current === value) return;
    this.current = value;
    this.listeners.forEach(listener => listener());
  }
}
