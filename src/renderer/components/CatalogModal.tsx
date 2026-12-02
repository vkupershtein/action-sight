import type { JSX } from 'preact';
import { useMemo } from 'preact/hooks';
import {
  buildCatalogPreview,
  buildTemplateIdentityKey,
  filterCatalogItems,
  getCatalogCategories,
  groupCatalogItems,
  type ActionModalsStore
} from '../stores/action-modals-store';
import { useVanillaStore } from '../stores/use-store';

export interface CatalogModalProps {
  store: ActionModalsStore;
}

/**
 * Render the Action Library modal backed by ActionModalsStore.
 * @param {CatalogModalProps} props - Component props.
 * @returns {JSX.Element}
 */
export function CatalogModal({ store }: CatalogModalProps): JSX.Element {
  const isOpen = useVanillaStore(store, (state) => state.catalogOpen);
  const catalog = useVanillaStore(store, (state) => state.catalog);
  const installedKeys = useVanillaStore(store, (state) => state.installedTemplateKeys);
  const search = useVanillaStore(store, (state) => state.catalogSearch);
  const category = useVanillaStore(store, (state) => state.catalogCategory);

  const installedKeySet = useMemo(() => new Set(installedKeys), [installedKeys]);
  const categories = useMemo(() => getCatalogCategories(catalog), [catalog]);
  const groupedItems = useMemo(
    () => groupCatalogItems(filterCatalogItems(catalog, search, category)),
    [catalog, search, category]
  );

  const handleBackdropClick = (event: MouseEvent): void => {
    if (event.target === event.currentTarget) {
      store.getState().closeCatalog();
    }
  };

  return (
    <div id="catalogModal" className={isOpen ? 'modal active' : 'modal'} onClick={handleBackdropClick}>
      <div className="modal-content catalog-modal-dialog">
        <div className="modal-header">
          <div className="modal-header-title-wrap">
            <svg className="modal-header-icon" width="18" height="16" viewBox="0 0 18 16" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path d="M16 2.43164C16 2.18281 15.9042 1.95011 15.7441 1.7832C15.585 1.61735 15.3761 1.52941 15.165 1.5293L11.9648 1.53125C11.4682 1.53109 10.9765 1.65117 10.5293 1.88379C10.4105 1.94561 10.295 2.01539 10.1846 2.0918C9.36117 2.66151 8.16778 2.66108 7.34473 2.09082C7.23428 2.01428 7.1189 1.94474 7 1.88281C6.55279 1.64993 6.06125 1.5293 5.56445 1.5293H2.36426C2.15333 1.5294 1.94426 1.6166 1.78516 1.78223C1.62491 1.94915 1.5293 2.18266 1.5293 2.43164V12.4316C1.52938 12.6804 1.62507 12.9132 1.78516 13.0801C1.94427 13.2458 2.15326 13.3329 2.36426 13.333H5.56445C6.30955 13.333 7.04345 13.5138 7.70703 13.8594C8.30847 14.1726 9.22083 14.1726 9.82227 13.8594C10.4858 13.5138 11.2197 13.333 11.9648 13.333H15.165C15.376 13.3329 15.585 13.2458 15.7441 13.0801C15.9042 12.9132 15.9999 12.6804 16 12.4316V2.43164ZM8 12.2646V4.26465C8 3.84215 8.34215 3.5 8.76465 3.5C9.18715 3.5 9.5293 3.84215 9.5293 4.26465V12.2646C9.5293 12.6871 9.18715 13.0293 8.76465 13.0293C8.34215 13.0293 8 12.6871 8 12.2646ZM17.5293 12.4316C17.5292 13.0664 17.2882 13.6816 16.8486 14.1396C16.408 14.5988 15.8033 14.8629 15.166 14.8633H11.9648C11.468 14.8633 10.9766 14.9838 10.5293 15.2168C9.48492 15.7607 8.04438 15.7607 7 15.2168C6.55274 14.9838 6.06132 14.8633 5.56445 14.8633H2.36328C1.72604 14.8629 1.12125 14.5988 0.680664 14.1396C0.241126 13.6816 8.27316e-05 13.0664 0 12.4316V2.43164C0 1.79657 0.24177 1.18086 0.681641 0.722656C1.12242 0.263674 1.72699 0.000107855 2.36426 0H5.56445C6.30955 0 7.04345 0.180752 7.70703 0.526367C7.88309 0.618077 8.05313 0.720283 8.21582 0.833008C8.51503 1.04035 9.01512 1.04118 9.31445 0.833984C9.4772 0.72133 9.64713 0.617998 9.82324 0.526367C10.4864 0.181407 11.2194 0.00188546 11.9639 0.00195312L15.165 0C15.8023 0.000378561 16.408 0.264453 16.8486 0.723633C17.2881 1.18176 17.5293 1.7969 17.5293 2.43164V12.4316Z" fill="#FF822E" />
            </svg>
            <h3>LIBRARY</h3>
          </div>
          <button
            type="button"
            className="close-btn modal-close-icon-btn"
            id="closeCatalogModal"
            aria-label="Close modal"
            onClick={() => store.getState().closeCatalog()}
          >
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path d="M9.65979 0.318405C9.21209 -0.113814 8.49429 -0.1048 8.05769 0.338146L5 3.43947L3.47115 1.88881L1.94231 0.338146C1.50571 -0.1048 0.78791 -0.113813 0.340213 0.318405C-0.105632 0.748947 -0.114366 1.4544 0.320473 1.89556L3.15998 4.77558L3.38024 5L3.15998 5.22442L0.320473 8.10444C-0.114366 8.5456 -0.105632 9.25105 0.340213 9.68159C0.787909 10.1138 1.50571 10.1048 1.94231 9.66185L5 6.56053L8.05769 9.66185C8.49429 10.1048 9.21209 10.1138 9.65979 9.68159C10.1056 9.25105 10.1144 8.5456 9.67953 8.10444L6.84002 5.22442L6.61976 5L6.84002 4.77558L9.67953 1.89556C10.1144 1.4544 10.1056 0.748947 9.65979 0.318405Z" fill="currentColor" />
            </svg>
          </button>
        </div>
        <div className="modal-body catalog-modal-body">
          <div className="catalog-toolbar">
            <input
              type="text"
              id="catalogSearchInput"
              className="catalog-search-input"
              placeholder="Search actions..."
              autoComplete="off"
              value={search}
              onInput={(event) => store.getState().setCatalogSearch(event.currentTarget.value)}
            />
            <div className="custom-select-pill-wrap catalog-category-wrap">
              <select
                id="catalogCategorySelect"
                className="custom-select-pill catalog-category-select"
                value={category}
                onChange={(event) => store.getState().setCatalogCategory(event.currentTarget.value)}
              >
                <option value="all">All categories</option>
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
              <svg className="select-chevron-icon" width="12" height="12" viewBox="0 0 12 12" fill="none">
                <path d="M2.5 4.5L6 8L9.5 4.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </div>
          </div>
          <div id="catalogList" className="catalog-list">
            {groupedItems.length === 0 ? (
              <div className="catalog-empty">No actions match your filters.</div>
            ) : (
              groupedItems.map(([groupName, groupItems]) => (
                <div key={groupName} className="catalog-group-section">
                  <div className="catalog-category-title">{groupName}</div>
                  <div className="catalog-group-container">
                    {groupItems.map((item) => {
                      const identityKey = buildTemplateIdentityKey(item);
                      const isInstalled = Boolean(identityKey) && installedKeySet.has(identityKey);
                      const previewText = buildCatalogPreview(item);

                      return (
                        <div key={item.id || item.name} className="catalog-item">
                          <div className="catalog-item-info">
                            <div className="catalog-item-name">{item.name}</div>
                            <div className="catalog-item-preview">{previewText}</div>
                          </div>
                          <div className="catalog-item-actions">
                            {isInstalled ? (
                              <span className="catalog-installed-label">Installed</span>
                            ) : (
                              <button
                                type="button"
                                className="catalog-install-btn"
                                data-template-id={item.id}
                                onClick={() => {
                                  void store.getState().installCatalogTemplate(item);
                                }}
                              >
                                Install
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
