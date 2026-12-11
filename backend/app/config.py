import os

from dotenv import load_dotenv


# Load environment variables from the local .env file.
load_dotenv()


class Config:

    # AI provider configuration
    GROQ_API_KEY = os.getenv("GROQ_API_KEY")

    GROQ_MODEL = os.getenv(
        "GROQ_MODEL",
        "openai/gpt-oss-120b"
    )

    # Database configuration
    CHAT_DB_HOST = os.getenv("CHAT_DB_HOST", "127.0.0.1")

    CHAT_DB_PORT = int(os.getenv("CHAT_DB_PORT", "5433"))

    CHAT_DB_NAME = os.getenv("CHAT_DB_NAME", "realtime_chat")

    CHAT_DB_USER = os.getenv("CHAT_DB_USER", "chat_dev")

    CHAT_DB_PASSWORD = os.getenv("CHAT_DB_PASSWORD")

    CHAT_DB_CONNECT_TIMEOUT = int(
        os.getenv("CHAT_DB_CONNECT_TIMEOUT", "5")
    )