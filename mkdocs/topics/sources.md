# Source Overview
Sources are connections to your data warehouses or databases. This page describes some best practices around setting up sources. 

!!! tip
    There is specific documentation on how to connect to a variety of databases in the Configuration documentation ([ie. PostgresSQL](/../reference/configuration/Sources/PostgresqlSource/), [Amazon Redshift](/../reference/configuration/Sources/RedshiftSource/))

## Supported Connectors 
Sources are typically OLAP or OLTP SQL based data warehouses and databases. 

We have pre-built connectors for the most popular databases; however, you can also bring in nosql data stores, APIs, scripts and document sources by giving a Source a [Seed](/../reference/configuration/Sources/DuckdbSource/Seed/) — a command whose csv output is loaded into a table on that Source.
<div class="grid cards" markdown>

- ![](../assets/source-logos/sqlite.png) [:octicons-arrow-right-24: Docs](/../reference/configuration/Sources/SqliteSource/)
- ![](../assets/source-logos/postgres.png) [:octicons-arrow-right-24: Docs](/../reference/configuration/Sources/PostgresqlSource/)
- ![](../assets/source-logos/snowflake.png) [:octicons-arrow-right-24: Docs](/../reference/configuration/Sources/SnowflakeSource/)
- ![](../assets/source-logos/mysql.png) [:octicons-arrow-right-24: Docs](/../reference/configuration/Sources/MysqlSource/)
- ![](../assets/source-logos/bigquery.png) [:octicons-arrow-right-24: Docs](/../reference/configuration/Sources/BigQuerySource/)
- ![](../assets/source-logos/redshift.png) [:octicons-arrow-right-24: Docs](/../reference/configuration/Sources/RedshiftSource/)
- ![](../assets/source-logos/duckdb.png) [:octicons-arrow-right-24: Docs](/../reference/configuration/Sources/DuckdbSource/)
</div>

To read a data file, such as CSV, Parquet, JSON or Excel, use a [`file` source](source-types.md#file).

## One Project Many Sources
Visivo enables you to configure multiple sources in a single project. 

This is really useful for joining together data that lives in different sources. 

Once your sources are set up, you can bring data together in a single chart with insights whose models originate from different sources. To join data that does not already live together, load each dataset onto one Source with [Seeds](/../reference/configuration/Sources/DuckdbSource/Seed/) and query them with a single model.


## Environments 
We recommend that you think of a source as a consistent data source you have across environments.  

For example lets say you have an application that stores its data in a PostgreSQL database call `app_db` and runs locally, in staging, and in production. 

You have three separate databases, but they all used to run your application, so we'd recommend making that a single `source`. The following might be how you set up the source in your project:

``` yaml
sources:
  - name: domain_source
    database: app_db
    type: postgresql
    port: 5432
    host: ${env.APP_HOST}
    username: ${env.APP_DATABASE_USERNAME}
    password: ${env.APP_DATABASE_PASSWORD}
```

This structure then allows you to set your username, password, and host differently in each environment to connect with the right app_db.

See [Environment Variables](environment-variables.md) for the full reference on the `${env.VAR_NAME}` syntax, where it works, and how Visivo loads `.env` files.
