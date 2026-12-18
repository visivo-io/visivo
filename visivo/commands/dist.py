import click
from visivo.commands.options import (
    working_dir,
    output_dir,
    source,
    dbt_profile,
    dbt_target,
    dist_dir,
    deployment_root,
    duckdb_from_cdn,
)


@click.command()
@working_dir
@output_dir
@source
@dbt_profile
@dbt_target
@dist_dir
@deployment_root
@duckdb_from_cdn
def dist(
    working_dir,
    output_dir,
    source,
    dbt_profile,
    dbt_target,
    dist_dir,
    deployment_root,
    duckdb_from_cdn,
):
    """
    Creates a distributable version of this dashboard and stores it in a 'dist' folder.
    This folder can be statically deployed to any web server, hosting service, or bucket storage.

    Note: Make sure to run `visivo run` before running `visivo dist`.
    """
    from visivo.logger.logger import Logger

    Logger.instance().debug("Creating Dist")

    from visivo.commands.dist_phase import dist_phase

    dist_phase(
        working_dir=working_dir,
        output_dir=output_dir,
        default_source=source,
        dbt_profile=dbt_profile,
        dbt_target=dbt_target,
        dist_dir=dist_dir,
        deployment_root=deployment_root,
        duckdb_from_cdn=duckdb_from_cdn,
    )
    Logger.instance().success(f"Created dist folder: {dist_dir}")
    Logger.instance().info(
        "Only work saved to project files is included. Drafts held in a running "
        "`visivo serve` session are not; save them first."
    )
    Logger.instance().info(
        f"Preview it with: npx serve -s {dist_dir}. "
        "The -s flag answers every path with index.html, so links to a dashboard or to "
        "lineage open directly. "
        "Opening index.html from file:// does not work, because the viewer needs a web server. "
        "To host under a sub-path, pass --deployment-root."
    )
