"""Financial service providers, their services, and credential login fields."""

from enum import Enum
from typing import Any, ClassVar

cc_providers = [
    "amex",
    "behatsdaa",
    "beyahad bishvilha",
    "isracard",
    "max",
    "visa cal",
    "test_credit_card",
    "test_credit_card_2fa",
]

bank_providers = [
    "beinleumi",
    "discount",
    "hapoalim",
    "leumi",
    "massad",
    "mercantile",
    "mizrahi",
    "onezero",
    "otsar hahayal",
    "union",
    "yahav",
    "test_bank",
    "test_bank_2fa",
]


# Providers offered when adding an insurance account. HaPhoenix is deprecated in
# favour of the pension clearing house, which reports the same policies plus
# every other fund the saver holds; it is left out of this list but stays in
# the scraper registry, so an existing HaPhoenix credential keeps scraping.
insurance_providers = [
    "mislaka",
]

# Insurance provider -> the provider that replaced it. The replacement adopts
# the policies, deposits and investments its predecessor created; a later
# scrape by the predecessor may only refresh a policy's balance, and only with
# a newer one.
SUPERSEDED_INSURANCE_PROVIDERS = {"hafenix": "mislaka"}

# ``ScrapingResult.extras`` key under which the clearing-house scraper hands
# back its monthly household summaries (mirrors
# ``scraper.providers.insurances.mislaka.CLEARING_HOUSE_REPORTS``).
CLEARING_HOUSE_REPORTS_EXTRA = "clearing_house_reports"

# ``ScrapingResult.extras`` flag a scraper raises when it could not read the
# provider's pending charges, so their absence says nothing about them.
PENDING_INCOMPLETE_EXTRA = "pending_incomplete"


class Services(Enum):
    """Enum defining the types of financial services supported by the application.

    Attributes
    ----------
    CREDIT_CARD : str
        Identifier for credit card services.
    BANK : str
        Identifier for banking services.
    INSURANCE : str
        Identifier for insurance services.
    CASH : str
        Identifier for cash services.
    MANUAL_INVESTMENTS : str
        Identifier for manual investment services.
    """

    CREDIT_CARD = "credit_cards"
    BANK = "banks"
    INSURANCE = "insurances"
    CASH = "cash"
    MANUAL_INVESTMENTS = "manual_investments"


class Fields(Enum):
    """Enum defining field names used for credential information.

    These fields represent different types of credential information required
    by various financial service providers.

    Attributes
    ----------
    ID : str
        Field name for ID number.
    CARD_6_DIGITS : str
        Field name for the first 6 digits of a credit card.
    PASSWORD : str
        Field name for password.
    USERNAME : str
        Field name for username.
    USER_CODE : str
        Field name for user code.
    NUM : str
        Field name for a numeric identifier.
    NATIONAL_ID : str
        Field name for national ID number.
    EMAIL : str
        Field name for email address.
    PHONE_NUMBER : str
        Field name for phone number.
    """

    ID = "id"
    CARD_6_DIGITS = "card6Digits"
    PASSWORD = "password"
    USERNAME = "username"
    USER_CODE = "userCode"
    NUM = "num"
    NATIONAL_ID = "nationalID"
    EMAIL = "email"
    PHONE_NUMBER = "phoneNumber"


class CredentialStorage(Enum):
    """Which of an account's login details are saved between syncs.

    Attributes
    ----------
    ALL : str
        Everything the login needs, so the account can sync by itself.
    NO_PASSWORD : str
        Everything but the password, which is typed at every sync.
    NOTHING : str
        No login detail at all; every one is typed at every sync.
    """

    ALL = "all"
    NO_PASSWORD = "no_password"
    NOTHING = "nothing"


class LoginFields:
    """Class defining the required login fields for different financial service providers.

    The scraper framework's ``PROVIDER_CONFIGS`` is the source for every real
    provider; the mapping here covers only the names it does not list.

    Attributes
    ----------
    providers_fields : dict
        Required field names of the providers ``PROVIDER_CONFIGS`` lacks.
    """

    providers_fields: ClassVar[dict[str, list[str]]] = {
        # Insurers no scraper supports any more; stored credentials may remain.
        "menora": ["username", "password"],
        "clal": ["username", "password"],
        "harel": ["username", "password"],
        # Test Providers
        "test_bank": ["username", "password"],
        "test_bank_2fa": ["email", "password", "phoneNumber"],
        "test_credit_card": ["username", "password"],
        "test_credit_card_2fa": ["email", "password", "phoneNumber"],
    }

    @staticmethod
    def _provider_config(provider: str) -> Any:
        """Return the scraper framework's config for a provider, or ``None``."""
        import importlib
        import os
        import sys

        project_root = os.path.dirname(
            os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        )
        if project_root not in sys.path:
            sys.path.insert(0, project_root)
        return importlib.import_module(
            "scraper.models.credentials"
        ).PROVIDER_CONFIGS.get(provider)

    @staticmethod
    def get_optional_fields(provider: str) -> list[str]:
        """Get the login fields a provider can do without.

        Parameters
        ----------
        provider : str
            The name of the provider.

        Returns
        -------
        list[str]
            Field names used only when present (e.g. Max's ID number).
        """
        config = LoginFields._provider_config(provider)
        return list(config.optional_fields) if config else []

    @staticmethod
    def get_fields(provider: str) -> list[str]:
        """Get the login fields for a specific provider, optional ones last.

        Looks up the provider in the scraper framework's ``PROVIDER_CONFIGS``
        first, falling back to ``providers_fields`` for the
        providers it does not list.

        Parameters
        ----------
        provider : str
            The name of the provider (e.g., 'max', 'hapoalim').

        Returns
        -------
        list[str]
            Required field names followed by optional ones (e.g. Max's ID
            number, used only when Max asks for it).
        """
        config = LoginFields._provider_config(provider)
        if config:
            return config.required_fields + config.optional_fields
        return LoginFields.providers_fields.get(provider, [])
