//! Error type shared by handlers: every failure becomes the usual JSON envelope.

use axum::{
    http::StatusCode,
    response::{IntoResponse, Response},
    Json,
};
use serde_json::json;

#[derive(Debug)]
pub enum AppError {
    Valkey(redis::RedisError),
    Pg(sqlx::Error),
    /// 400 with the given message.
    BadRequest(String),
    /// 404 with the given message.
    NotFound(String),
}

pub type AppResult<T> = Result<T, AppError>;

impl From<redis::RedisError> for AppError {
    fn from(e: redis::RedisError) -> Self {
        AppError::Valkey(e)
    }
}

impl From<sqlx::Error> for AppError {
    fn from(e: sqlx::Error) -> Self {
        AppError::Pg(e)
    }
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let (status, message) = match self {
            AppError::Valkey(ref e) => {
                tracing::error!("valkey error: {e}");
                (StatusCode::SERVICE_UNAVAILABLE, "service unavailable")
            }
            AppError::Pg(ref e) => {
                tracing::error!("postgres error: {e}");
                (StatusCode::SERVICE_UNAVAILABLE, "database unavailable")
            }
            AppError::BadRequest(ref m) => (StatusCode::BAD_REQUEST, m.as_str()),
            AppError::NotFound(ref m) => (StatusCode::NOT_FOUND, m.as_str()),
        };
        (
            status,
            Json(json!({ "success": false, "message": message })),
        )
            .into_response()
    }
}

impl std::fmt::Display for AppError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            AppError::Valkey(e) => write!(f, "valkey: {e}"),
            AppError::Pg(e) => write!(f, "postgres: {e}"),
            AppError::BadRequest(m) => write!(f, "bad request: {m}"),
            AppError::NotFound(m) => write!(f, "not found: {m}"),
        }
    }
}

impl std::error::Error for AppError {}

impl From<redis::ParsingError> for AppError {
    fn from(e: redis::ParsingError) -> Self {
        AppError::Valkey((redis::ErrorKind::Parse, "parse", e.to_string()).into())
    }
}
