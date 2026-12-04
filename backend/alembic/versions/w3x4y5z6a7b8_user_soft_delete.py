"""soft-delete flag for users (admin "delete partner / admin")
Revision ID: w3x4y5z6a7b8
Revises: v2w3x4y5z6a7
"""
from alembic import op
import sqlalchemy as sa

revision = 'w3x4y5z6a7b8'
down_revision = 'v2w3x4y5z6a7'


def upgrade():
    with op.batch_alter_table('users') as b:
        b.add_column(sa.Column('deleted_at', sa.DateTime(), nullable=True))
    op.create_index('ix_users_deleted_at', 'users', ['deleted_at'])


def downgrade():
    op.drop_index('ix_users_deleted_at', table_name='users')
    with op.batch_alter_table('users') as b:
        b.drop_column('deleted_at')
