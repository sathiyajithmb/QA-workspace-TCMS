"""Support local automation pipelines without a project or cycle."""
from alembic import op
import sqlalchemy as sa


revision = '0018_standalone_pipelines'
down_revision = '0017_resource_item_parent'
branch_labels = None
depends_on = None


def upgrade():
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if 'automation_pipelines' not in inspector.get_table_names():
        op.create_table(
            'automation_pipelines',
            sa.Column('id', sa.Integer(), primary_key=True),
            sa.Column('name', sa.String(120), nullable=False, unique=True),
            sa.Column('script_path', sa.String(1024), nullable=False),
            sa.Column('user_id', sa.Integer(), sa.ForeignKey('users.id'), nullable=False),
            sa.Column('created_at', sa.DateTime(timezone=True), nullable=True),
        )

    inspector = sa.inspect(bind)
    columns = {column['name']: column for column in inspector.get_columns('automation_runs')}
    foreign_keys = inspector.get_foreign_keys('automation_runs')
    local_script = columns.get('local_script')
    needs_pipeline_fk = not any(
        foreign_key['constrained_columns'] == ['pipeline_id']
        and foreign_key['referred_table'] == 'automation_pipelines'
        for foreign_key in foreign_keys
    )
    if (
        not columns['project_id']['nullable']
        or not columns['cycle_id']['nullable']
        or local_script is None
        or local_script['type'].length != 1024
        or 'pipeline_id' not in columns
        or needs_pipeline_fk
    ):
        with op.batch_alter_table('automation_runs') as batch:
            if not columns['project_id']['nullable']:
                batch.alter_column(
                    'project_id', existing_type=columns['project_id']['type'], nullable=True,
                )
            if not columns['cycle_id']['nullable']:
                batch.alter_column(
                    'cycle_id', existing_type=columns['cycle_id']['type'], nullable=True,
                )
            if local_script is None:
                batch.add_column(sa.Column('local_script', sa.String(1024), nullable=True))
            elif local_script['type'].length != 1024:
                batch.alter_column(
                    'local_script',
                    existing_type=local_script['type'],
                    type_=sa.String(1024),
                    nullable=True,
                )
            if 'pipeline_id' not in columns:
                batch.add_column(sa.Column('pipeline_id', sa.Integer(), nullable=True))
            if needs_pipeline_fk:
                batch.create_foreign_key(
                    'fk_automation_runs_pipeline_id_automation_pipelines',
                    'automation_pipelines', ['pipeline_id'], ['id'],
                )


def downgrade():
    raise RuntimeError('This migration is intentionally forward-only.')
