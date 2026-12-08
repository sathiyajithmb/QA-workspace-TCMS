"""Store runner console output and standalone pipeline schedules."""
from alembic import op
import sqlalchemy as sa


revision = '0019_pipeline_console_sched'
down_revision = '0018_standalone_pipelines'
branch_labels = None
depends_on = None


def upgrade():
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    run_columns = {column['name'] for column in inspector.get_columns('automation_runs')}
    if 'console_log' not in run_columns:
        op.add_column('automation_runs', sa.Column('console_log', sa.Text(), nullable=True))

    inspector = sa.inspect(bind)
    if 'automation_pipeline_schedules' not in inspector.get_table_names():
        op.create_table(
            'automation_pipeline_schedules',
            sa.Column('id', sa.Integer(), primary_key=True),
            sa.Column('pipeline_id', sa.Integer(), sa.ForeignKey('automation_pipelines.id'), nullable=False),
            sa.Column('user_id', sa.Integer(), sa.ForeignKey('users.id'), nullable=False),
            sa.Column('name', sa.String(120), nullable=False),
            sa.Column('frequency', sa.String(10), nullable=False),
            sa.Column('timezone', sa.String(40), nullable=False),
            sa.Column('start_at', sa.DateTime(timezone=True), nullable=False),
            sa.Column('next_run_at', sa.DateTime(timezone=True), nullable=False),
            sa.Column('enabled', sa.Boolean(), nullable=False, server_default=sa.true()),
            sa.Column('last_run_id', sa.Integer(), sa.ForeignKey('automation_runs.id'), nullable=True),
            sa.Column('last_error', sa.Text(), nullable=True),
            sa.Column('created_at', sa.DateTime(timezone=True), nullable=True),
        )

    indexes = {
        index['name'] for index in sa.inspect(bind).get_indexes('automation_pipeline_schedules')
    }
    if 'ix_automation_pipeline_schedules_next_run_at' not in indexes:
        op.create_index(
            'ix_automation_pipeline_schedules_next_run_at',
            'automation_pipeline_schedules',
            ['next_run_at'],
        )


def downgrade():
    raise RuntimeError('This migration is intentionally forward-only.')
