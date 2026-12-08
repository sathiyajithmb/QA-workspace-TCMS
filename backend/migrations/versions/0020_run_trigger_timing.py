"""Track standalone run trigger type and duration."""
from alembic import op
import sqlalchemy as sa


revision = '0020_run_trigger_timing'
down_revision = '0019_pipeline_console_sched'
branch_labels = None
depends_on = None


def upgrade():
    columns = {
        column['name'] for column in sa.inspect(op.get_bind()).get_columns('automation_runs')
    }
    if 'trigger_type' not in columns:
        op.add_column('automation_runs', sa.Column(
            'trigger_type', sa.String(20), nullable=False, server_default='manual'))
    if 'started_at' not in columns:
        op.add_column('automation_runs', sa.Column('started_at', sa.DateTime(timezone=True), nullable=True))
    if 'finished_at' not in columns:
        op.add_column('automation_runs', sa.Column('finished_at', sa.DateTime(timezone=True), nullable=True))


def downgrade():
    raise RuntimeError('This migration is intentionally forward-only.')
