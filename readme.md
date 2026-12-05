# eduMEET management server

The management server provides managed rooms, tenant administration and
authentication. This repository owns the service APIs, configuration and
implementation details.

## Documentation

- [Getting started](docs/management-server-guide.md#getting-started)
- [Database](docs/management-server-guide.md#database): PostgreSQL; MySQL and MariaDB are deprecated
- [Testing and test database setup](docs/management-server-guide.md#testing)
- [Calendar invites](docs/calendar-invites.md)
- [Tenant rules](docs/tenant-rules.md)
- [Bot providers and jobs](docs/bot-providers.md)
- [Full Docker deployment and invite setup](https://github.com/edumeet/edumeet-docker)
- [Development and contributions](CONTRIBUTING.md)

The [management-server guide](docs/management-server-guide.md) covers service
setup and general API examples. Feature details are in the linked guides.

<a name="about"></a><a name="getting-started"></a><a name="testing"></a>
<a name="dev-tips-for-testing-with-curl"></a><a name="auth-with-user"></a>
<a name="use-user-with-jwt"></a><a name="add-room"></a><a name="get-rooms"></a>
<a name="calendar-invites-itip--rfc-5545"></a><a name="relevant-api-surface"></a>
<a name="end-to-end-sanity-check"></a><a name="internal-modules"></a><a name="rules"></a>
<a name="data-model"></a><a name="how-access-is-decided"></a><a name="setting-a-tenant-up"></a>
<a name="examples"></a><a name="when-rules-fire"></a>
<a name="if-you-were-already-using-rules"></a>
<a name="diagnosing-a-rule-that-is-not-doing-what-you-expect"></a>
<a name="known-limitations"></a>
<a name="bots-recorders-streamers-transcribers"></a><a name="tenant-language"></a>
<a name="bot-jobs-per-room"></a><a name="bot-providers"></a>

Older section links still work. Current details are in the
[calendar invites](docs/calendar-invites.md), [tenant rules](docs/tenant-rules.md)
and [bot providers](docs/bot-providers.md) guides.
