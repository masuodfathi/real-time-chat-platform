from app.config import config

import psycopg


def connect_db():

     # Validate the required database password.
    if not config.CHAT_DB_PASSWORD:
        raise RuntimeError(
            "CHAT_DB_PASSWORD environment variable is not set. "
            "Please set it to the database password."
        )
    # Open a connection to the local PostgreSQL service.
    return psycopg.connect(
        host=config.CHAT_DB_HOST,
        port=config.CHAT_DB_PORT,
        dbname=config.CHAT_DB_NAME,
        user=config.CHAT_DB_USER,
        password=config.CHAT_DB_PASSWORD,
        connect_timeout=config.CHAT_DB_CONNECT_TIMEOUT,
    )