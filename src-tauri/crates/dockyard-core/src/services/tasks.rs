use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::{Mutex, watch};

#[derive(Clone)]
pub struct CancelToken {
    tx: Arc<watch::Sender<bool>>,
    rx: watch::Receiver<bool>,
}

impl Default for CancelToken {
    fn default() -> Self {
        Self::new()
    }
}

impl CancelToken {
    pub fn new() -> Self {
        let (tx, rx) = watch::channel(false);
        Self {
            tx: Arc::new(tx),
            rx,
        }
    }

    pub fn cancel(&self) {
        let _ = self.tx.send(true);
    }

    pub fn is_cancelled(&self) -> bool {
        *self.rx.borrow()
    }

    pub async fn cancelled(&mut self) {
        if *self.rx.borrow() {
            return;
        }
        while self.rx.changed().await.is_ok() {
            if *self.rx.borrow() {
                return;
            }
        }
    }
}

#[derive(Clone, Default)]
pub struct TaskRegistry {
    tokens: Arc<Mutex<HashMap<String, CancelToken>>>,
}

impl TaskRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    pub async fn register(&self, task_id: impl Into<String>) -> CancelToken {
        let token = CancelToken::new();
        self.tokens.lock().await.insert(task_id.into(), token.clone());
        token
    }

    pub async fn register_with(&self, task_id: impl Into<String>, token: CancelToken) {
        self.tokens.lock().await.insert(task_id.into(), token);
    }

    pub async fn cancel(&self, task_id: &str) -> bool {
        let guard = self.tokens.lock().await;
        if let Some(token) = guard.get(task_id) {
            token.cancel();
            true
        } else {
            false
        }
    }

    pub async fn unregister(&self, task_id: &str) {
        self.tokens.lock().await.remove(task_id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn cancel_token_notifies_waiters() {
        let token = CancelToken::new();
        assert!(!token.is_cancelled());
        let mut waiter = token.clone();
        let handle = tokio::spawn(async move {
            waiter.cancelled().await;
            true
        });
        token.cancel();
        assert!(token.is_cancelled());
        assert!(handle.await.unwrap());
    }

    #[tokio::test]
    async fn task_registry_registers_cancels_and_unregisters() {
        let reg = TaskRegistry::new();
        let token = reg.register("task-1").await;
        assert!(!token.is_cancelled());
        assert!(reg.cancel("task-1").await);
        assert!(token.is_cancelled());
        assert!(!reg.cancel("missing").await);
        reg.unregister("task-1").await;
        assert!(!reg.cancel("task-1").await);
    }
}
