"""Which API routers the app mounts, where, and in what order."""

import importlib
from typing import NamedTuple

from fastapi import FastAPI


class RouterMount(NamedTuple):
    """One router module and where it is mounted.

    Attributes
    ----------
    module : str
        Module under ``backend.routes`` exposing ``router``.
    prefix : str
        URL prefix the router is mounted at.
    tag : str
        OpenAPI tag for its operations.
    optional : bool
        Skip the router when its module cannot be imported — keyring and
        Playwright are absent on the serverless deployment.
    revalidates : bool
        Answer an unchanged read with a 304
        (:mod:`backend.middleware.revalidation`). Only for a router whose
        every GET depends on nothing but the database, the date and the
        caller's mode — not on the keyring, the clock, or a running scrape —
        and is fit to sit in the browser's cache.
    """

    module: str
    prefix: str
    tag: str
    optional: bool = False
    revalidates: bool = False


# Mount order is route-matching order.
ROUTERS: tuple[RouterMount, ...] = (
    RouterMount("transactions", "/api/transactions", "Transactions", revalidates=True),
    RouterMount("budget", "/api/budget", "Budget", revalidates=True),
    RouterMount(
        "budget_month_overrides",
        "/api/budget-month-overrides",
        "Budget Month Overrides",
        revalidates=True,
    ),
    RouterMount("tagging", "/api/tagging", "Tagging", revalidates=True),
    RouterMount("investments", "/api/investments", "Investments", revalidates=True),
    RouterMount("liabilities", "/api/liabilities", "Liabilities", revalidates=True),
    RouterMount("analytics", "/api/analytics", "Analytics", revalidates=True),
    RouterMount("fire", "/api/fire", "Early Retirement", revalidates=True),
    RouterMount("rates", "/api/rates", "Rates", revalidates=True),
    RouterMount("backup", "/api/backups", "Backups"),
    RouterMount(
        "pending_refunds", "/api/pending-refunds", "Pending Refunds", revalidates=True
    ),
    RouterMount(
        "tagging_rules", "/api/tagging-rules", "Tagging Rules", revalidates=True
    ),
    RouterMount(
        "bank_balances", "/api/bank-balances", "Bank Balances", revalidates=True
    ),
    RouterMount(
        "cash_balances", "/api/cash-balances", "Cash Balances", revalidates=True
    ),
    RouterMount("card_billing", "/api/card-billing", "Card Billing", revalidates=True),
    RouterMount(
        "insurance_accounts",
        "/api/insurance-accounts",
        "Insurance Accounts",
        revalidates=True,
    ),
    RouterMount(
        "savings_goals", "/api/savings-goals", "Savings Goals", revalidates=True
    ),
    RouterMount(
        "imported_accounts",
        "/api/imported-accounts",
        "Imported Accounts",
        revalidates=True,
    ),
    RouterMount("onboarding", "/api/onboarding", "Onboarding"),
    RouterMount("version", "/api/version", "Version"),
    RouterMount("updates", "/api/updates", "Updates"),
    # In-app uninstall is macOS-only. The route file itself is platform-aware
    # and 400s on non-darwin, but it is registered everywhere so the OpenAPI
    # schema is stable across platforms.
    RouterMount("uninstall", "/api/uninstall", "Uninstall", optional=True),
    RouterMount("credentials", "/api/credentials", "Credentials", optional=True),
    # Scrape history is a plain DB read and must stay available even where the
    # scraper itself cannot be imported (serverless has no Playwright) —
    # otherwise every data source on the hosted demo reports "never synced".
    # Mounted before the gated router below so that one can override nothing
    # it owns.
    RouterMount("scraping_readonly", "/api/scraping", "Scraping"),
    RouterMount("scraping", "/api/scraping", "Scraping", optional=True),
    RouterMount(
        "sync_schedules", "/api/sync-schedules", "Sync Schedules", optional=True
    ),
    # pywebpush is absent on the serverless demo, which never scrapes.
    RouterMount("notifications", "/api/notifications", "Notifications", optional=True),
)

REVALIDATED_PREFIXES = tuple(
    f"{mount.prefix}/" for mount in ROUTERS if mount.revalidates
)

# Demo-mode toggling and DB reset helpers — never mounted in production
# unless explicitly enabled (see ``backend.main``).
TESTING_ROUTER = RouterMount("testing", "/api/testing", "Testing", optional=True)


def include_router_mount(app: FastAPI, mount: RouterMount) -> None:
    """Import one router module and mount its ``router`` on ``app``.

    Parameters
    ----------
    app : FastAPI
        Application to mount the router on.
    mount : RouterMount
        The router to mount.

    Raises
    ------
    ImportError
        When a required router's module cannot be imported; an optional
        router is skipped instead.
    """
    try:
        module = importlib.import_module(f"backend.routes.{mount.module}")
    except ImportError:
        if mount.optional:
            return
        raise
    app.include_router(module.router, prefix=mount.prefix, tags=[mount.tag])


def register_routers(app: FastAPI, *, include_testing: bool) -> None:
    """Mount every API router on ``app`` in :data:`ROUTERS` order.

    Parameters
    ----------
    app : FastAPI
        Application to mount the routers on.
    include_testing : bool
        Also mount the testing router, last.
    """
    mounts = (*ROUTERS, TESTING_ROUTER) if include_testing else ROUTERS
    for mount in mounts:
        include_router_mount(app, mount)
