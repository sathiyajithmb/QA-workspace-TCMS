"""Add resource_item_id to attachments table."""
from alembic import op
import sqlalchemy as sa

revision = '0018_resource_item_attachments'
down_revision = '0017_resource_item_parent'
branch_labels = None
depends_on = None


def upgrade():
    columns = [c['name'] for c in sa.inspect(op.get_bind()).get_columns('attachments')]
    if 'resource_item_id' not in columns:
        with op.batch_alter_table('attachments') as batch:
            batch.add_column(sa.Column('resource_item_id', sa.Integer(), nullable=True))
            batch.create_foreign_key('fk_attachments_resource_item', 'resource_items', ['resource_item_id'], ['id'])
            batch.create_index('ix_attachments_resource_item_id', ['resource_item_id'])


def downgrade():
    raise RuntimeError('This application migration is intentionally forward-only.')
