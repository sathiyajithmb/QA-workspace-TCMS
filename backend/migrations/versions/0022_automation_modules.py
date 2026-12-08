"""Create automation modules and group standalone scripts into them."""
from alembic import op
import sqlalchemy as sa


revision = '0022_automation_modules'
down_revision = '0021_merge_pipeline_heads'
branch_labels = None
depends_on = None


def upgrade():
    bind = op.get_bind()
    tables = set(sa.inspect(bind).get_table_names())
    if 'automation_modules' not in tables:
        op.create_table(
            'automation_modules',
            sa.Column('id', sa.Integer(), primary_key=True),
            sa.Column('name', sa.String(100), nullable=False, unique=True),
            sa.Column('user_id', sa.Integer(), sa.ForeignKey('users.id'), nullable=False),
            sa.Column('created_at', sa.DateTime(timezone=True), nullable=True),
        )

    columns = {column['name'] for column in sa.inspect(bind).get_columns('automation_pipelines')}
    if 'module_id' not in columns:
        op.add_column('automation_pipelines', sa.Column('module_id', sa.Integer(), nullable=True))

    metadata = sa.MetaData()
    pipelines = sa.Table('automation_pipelines', metadata, autoload_with=bind)
    modules = sa.Table('automation_modules', metadata, autoload_with=bind)
    for pipeline in bind.execute(sa.select(pipelines.c.id, pipelines.c.name, pipelines.c.user_id)).mappings():
        name = pipeline['name'] or ''
        module_name = name.split(' - ', 1)[0].strip() if ' - ' in name else 'Ic_automation'
        module_name = module_name or 'Ic_automation'
        module_id = bind.execute(sa.select(modules.c.id).where(modules.c.name == module_name)).scalar_one_or_none()
        if module_id is None:
            module_id = bind.execute(
                sa.insert(modules).values(name=module_name, user_id=pipeline['user_id'])
                .returning(modules.c.id)
            ).scalar_one()
        bind.execute(sa.update(pipelines).where(pipelines.c.id == pipeline['id']).values(module_id=module_id))

    constraints = sa.inspect(bind).get_unique_constraints('automation_pipelines')
    for constraint in constraints:
        if constraint.get('column_names') == ['name'] and constraint.get('name'):
            op.drop_constraint(constraint['name'], 'automation_pipelines', type_='unique')
    op.alter_column('automation_pipelines', 'module_id', existing_type=sa.Integer(), nullable=False)
    foreign_keys = sa.inspect(bind).get_foreign_keys('automation_pipelines')
    if not any(fk.get('constrained_columns') == ['module_id'] for fk in foreign_keys):
        op.create_foreign_key(
            'fk_automation_pipelines_module_id', 'automation_pipelines', 'automation_modules',
            ['module_id'], ['id'], ondelete='CASCADE',
        )
    indexes = {index['name'] for index in sa.inspect(bind).get_indexes('automation_pipelines')}
    if 'ix_automation_pipelines_module_id' not in indexes:
        op.create_index('ix_automation_pipelines_module_id', 'automation_pipelines', ['module_id'])
    constraints = sa.inspect(bind).get_unique_constraints('automation_pipelines')
    if not any(c.get('column_names') == ['module_id', 'name'] for c in constraints):
        op.create_unique_constraint(
            'uq_automation_pipeline_module_name', 'automation_pipelines', ['module_id', 'name'],
        )


def downgrade():
    raise RuntimeError('This migration is intentionally forward-only.')
