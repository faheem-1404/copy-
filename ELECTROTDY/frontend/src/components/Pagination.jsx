import { memo } from 'react';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';

function Pagination({ currentPage, totalItems, itemsPerPage, onPageChange }) {
  const totalPages = Math.ceil(totalItems / itemsPerPage);
  if (totalPages <= 1) return null;

  const maxVisible = 5;
  let startPage = Math.max(1, currentPage - 2);
  let endPage = Math.min(totalPages, startPage + maxVisible - 1);

  if (endPage - startPage + 1 < maxVisible) {
    startPage = Math.max(1, endPage - maxVisible + 1);
  }

  const pages = [];
  for (let i = startPage; i <= endPage; i++) {
    pages.push(i);
  }

  const handlePageClick = (p) => {
    if (p < 1 || p > totalPages || p === currentPage) return;
    onPageChange(p);
    const catalogEl = document.getElementById('catalog-section');
    if (catalogEl) {
      catalogEl.scrollIntoView({ behavior: 'smooth' });
    } else {
      window.scrollTo({ top: 450, behavior: 'smooth' });
    }
  };

  const startItem = (currentPage - 1) * itemsPerPage + 1;
  const endItem = Math.min(currentPage * itemsPerPage, totalItems);

  return (
    <div className="dev-pagination-container">
      <div className="pagination-info-text">
        Showing <strong>{startItem}</strong>–<strong>{endItem}</strong> of <strong>{totalItems.toLocaleString('en-IN')}</strong> Components
      </div>

      <div className="pagination-wrap">
        {/* First Page button */}
        <button
          type="button"
          className="page-btn nav-btn"
          disabled={currentPage <= 1}
          onClick={() => handlePageClick(1)}
          title="First Page"
        >
          <ChevronsLeft size={15} />
        </button>

        {/* Previous Page button */}
        <button
          type="button"
          className="page-btn nav-btn"
          disabled={currentPage <= 1}
          onClick={() => handlePageClick(currentPage - 1)}
          title="Previous Page"
        >
          <ChevronLeft size={15} />
        </button>

        {/* Start ellipsis */}
        {startPage > 1 && (
          <>
            <button
              type="button"
              className="page-btn"
              onClick={() => handlePageClick(1)}
            >
              1
            </button>
            {startPage > 2 && <span className="pagination-ellipsis">•••</span>}
          </>
        )}

        {/* Number buttons */}
        {pages.map((page) => (
          <button
            key={page}
            type="button"
            className={`page-btn ${page === currentPage ? 'active' : ''}`}
            onClick={() => handlePageClick(page)}
          >
            {page}
          </button>
        ))}

        {/* End ellipsis */}
        {endPage < totalPages && (
          <>
            {endPage < totalPages - 1 && <span className="pagination-ellipsis">•••</span>}
            <button
              type="button"
              className="page-btn"
              onClick={() => handlePageClick(totalPages)}
            >
              {totalPages}
            </button>
          </>
        )}

        {/* Next Page button */}
        <button
          type="button"
          className="page-btn nav-btn"
          disabled={currentPage >= totalPages}
          onClick={() => handlePageClick(currentPage + 1)}
          title="Next Page"
        >
          <ChevronRight size={15} />
        </button>

        {/* Last Page button */}
        <button
          type="button"
          className="page-btn nav-btn"
          disabled={currentPage >= totalPages}
          onClick={() => handlePageClick(totalPages)}
          title="Last Page"
        >
          <ChevronsRight size={15} />
        </button>
      </div>
    </div>
  );
}

export default memo(Pagination);
