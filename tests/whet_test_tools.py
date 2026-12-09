"""Small helpers for skipping tests when a tool isn't installed."""
import shutil


def has(*names):
    return any(shutil.which(n) for n in names)
