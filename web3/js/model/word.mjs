const { CN_action_view } = await import(`${CENOZO_URL}/js/action/view.mjs`);
const { CN_api } = await import(`${CENOZO_URL}/js/api.mjs`);
const { CN_base_model } = await import(`${CENOZO_URL}/js/model/base_model.mjs`);
const { CN_common } = await import(`${CENOZO_URL}/js/common.mjs`);
const { CN_modal_confirm } = await import(`${CENOZO_URL}/js/modal/confirm.mjs`);
const { CN_modal_input } = await import(`${CENOZO_URL}/js/modal/input.mjs`);
const { CN_session } = await import(`${CENOZO_URL}/js/session.mjs`);

export class CN_model_word extends CN_base_model {
  constructor() {
    super({
      wording: {
        singular: "word",
        plural: "words",
        posessive: "word's",
      },
      columns: {
        language: { column: "language.name", title: "Language" },
        word: { column: "word.word", title: "Word" },
        animal_code: { column: "word.animal_code", title: "Animal Code" },
        sister_word: { column: "sister_word.word", title: "Parent Sister" },
        compound_count: { title: "Compounds", type: "integer", table_prefix: false },
        misspelled: { column: "word.misspelled", title: "Misspelled", type: "boolean" },
        aft: { column: "word.aft", title: "AFT Type" },
        fas: { column: "word.fas", title: "FAS Type" },
        aft_total: { column: "word_test_type_total.aft_total", title: "#AFT", type: "integer" },
        fas_total: { column: "word_test_type_total.fas_total", title: "#FAS", type: "integer" },
        rey_total: { column: "word_test_type_total.rey_total", title: "#REY", type: "integer" },
        update_timestamp: { column: "word.update_timestamp", title: "Timestamp", type: "datetime" },
      },
      get_default_order: () => "word",
      properties: {
        language_id: {
          title: "Language",
          type: "enum",
          enum: {
            path: "language",
            modifier: {
              where: { column: "active", operator: "=", value: true },
              order: "language.name",
            },
          },
          is_constant: () => "view" == this.get_action_name(),
        },
        word: { title: "Word", is_constant: () => "view" == this.get_action_name() },
        animal_code: {
          title: "Animal Code",
          // regex is exactly 7 integers >= 0 delimited by a period (.)
          regex: "^(([0-9]|[1-9][0-9]+).){6}([0-9]|[1-9][0-9]+)$",
        },
        sister_word_id: {
          title: "Parent Sister Word",
          type: "typeahead",
          typeahead: CN_model_word.get_typeahead(),
          on_change: async (form_input, valid) => {
            const action = this.get_action();
            const sister_word_id = action.get_property_value_for_record("sister_word_id");

            let proceed = true;
            if (sister_word_id) {
              // warn if the sister word is an intrusion
              const response = await CN_api.get(`word/${sister_word_id}`, { select: { column: "fas" } });
              if ("intrusion" == response.fas) {
                proceed = await CN_modal_confirm.create_and_open({
                  title: "Parent Sister Word is Intrusion",
                  message: `
                    Warning: the parent sister word you have selected, "${form_input.get_value()}",
                    is an FAS intrusion.  Are you sure you have selected the correct word?
                  `,
                });
              }
            }

            await action.on_property_change("sister_word_id", proceed ? valid : false);
          },
          is_constant: () => (
            "view" == this.get_action_name() &&
            0 < this.get_action().get_property_value('compound_count')
          ),
        },
        misspelled: {
          title: "Misspelled",
          type: "boolean",
          // misspelled must stay as false once either the aft or fas is set to intrusion or primary
          is_constant: () => [
            this.get_action().get_property_value("aft"),
            this.get_action().get_property_value("fas")
          ].some(value => ["intrusion", "primary"].includes(value)),
        },
        aft: { title: "AFT Type", type: "enum" },
        fas: { title: "FAS Type", type: "enum" },
        description: { title: "Description", type: "text" },
        compound_count: { meta: {}, is_hidden: () => true },
      },
    });
  }

  /**
   * Non admins can only edit words under certain circumstances
   */
  allow_edit() {
    const action = this.get_action();
    return super.allow_edit() && !(
      3 > CN_session.get("role", "tier") &&
      null != action.get_property_value_for_record("misspelled") &&
      null != action.get_property_value_for_record("aft") &&
      null != action.get_property_value_for_record("fas")
    );
  }

  /**
   * Returns the HTML friendly name for a word
   * @return string
   */
  static get_word_html(word) {
    return `<span class="border border-secondary rounded-1 p-1">${word.code}</span> ${word.word}`;
  }

  /**
   * Determines whether a word is valid
   * Valid words start with a letter, may have [-' ] in the middle and ends with a letter,
   * must be 2+ characters long and may be enclosed by double-quotes (")
   * @param integer|[] language_id: Restricts words to the provided language id or array of language ids
   * @param string word
   * @return boolean
   */
  static is_word_valid(word, language_id = null) {
    word = word.replace(/^"([^"]+)"$/, "$1"); // remove double quotes at front/end
    let letters = "";
    if (language_id) {
      const list = CN_common.is_array(language_id) ? language_id : [language_id];
      letters = language_id.reduce((str, id) => {
        str += CN_session.get("setting", "special_letter")[id];
        return str;
      }, "");
    }

    var re = new RegExp(`^[a-z${letters}]([-' a-z${letters}]*[a-z${letters}])?$`);
    return null != word.match(re);
  }

  /**
   * Replace the parent method
   */
  static get_typeahead(params = {}) {
    return {
      min_length: 1,
      on_select: async (form_input, item) => {
        await form_input.set_value(null == item.value ? null : `${item.word} [${item.code}]`);
        form_input.commit_value();
        if (form_input.has_config("on_change")) {
          form_input.get_config("on_change")(form_input, await form_input.validate());
        }
      },
      get_list: async (value) => {
        // put the exact match at the top of the returned list
        const special_order = {};
        special_order[`word="${value}"`] = true;

        const api_params = CN_common.merge_objects({
          select: {
            column: [
              { column: "id", alias: "key" },
              "word",
              "aft",
              "fas",
              "language_id",
              { table: "language", column: "code" },
            ],
          },
          modifier: {
            where: [{
              column: "misspelled",
              operator: "=",
              value: false,
            }, {
              column: 'word.word',
              operator: 3 > value.length ? "=" : "LIKE",
              value: 3 > value.length ? value : `${value}%`
            }],
            order: [special_order, "word"],
            limit: 20,
          },
        }, params);

        return (await CN_api.get("word", api_params)).map(item => {
          item.value_prefix = `<span class="border border-secondary rounded-1 p-1">${item.code}</span> `;
          item.value = item.word;
          return item;
        });
      },
    };
  }

  /**
   * Extend parent method
   */
  get_child_model_list() {
    const action = this.get_action();
    return (
      "view" == action.get_type() && action.get_property_value("animal_code") ?
      super.get_child_model_list().filter(model => "compound" != model.get_name()) :
      super.get_child_model_list()
    );
  }
}

export class CN_view_word extends CN_action_view {
  /**
   * Extend parent method
   */
  async get_text(type) {
    if ("crumb" == type) {
      return this.get_property_value("word");
    }
    return await super.get_text(type);
  }

  /**
   * Additional actions must be taken after changing some properties
   */
  async on_set_property(prop_name, run = true) {
    // proceed as usual if setting misspelled to false or setting the aft or fas status
    if (
      ("misspelled" == prop_name && !this.get_property_value("misspelled")) ||
      ["aft", "fas"].includes(prop_name)
    ) {
      return await super.on_set_property(prop_name, run);
    }

    const word = this.get_property_value("word");
    const language_id = this.get_property_value("language_id");
    const language = this.get_property("language_id").form_input.get_config("enum").values.find(
      option => option.key == language_id
    ).value;

    const data = { correct_word: null, note: null };

    if ("misspelled" == prop_name) {
      const typeahead = {
        ...CN_model_word.get_typeahead({
          modifier: {
            where: { column: "word.language_id", operator: "=", value: language_id },
          },
        }),
        ...{
          allow_new: true,
          on_select: async (form_input, item) => {
            if (null == item.value) return;

            // update the form input if a word was selected
            if (item.word) {
              await form_input.set_value(`${item.word} [${item.code}]`);
              form_input.commit_value();
            } else {
              form_input.undo_value();
              await form_input.set_value(item.value, item.value);
            }

            if (form_input.has_config("on_change")) {
              form_input.get_config("on_change")(form_input, await form_input.validate());
            }
          },
        },
      };

      const modal = new CN_modal_input({
        title: "Select Correct Word",
        message: `
          Please select the correct spelling for this word.<br/><br/>
          If you provide a word then all test-entries using the misspelled word will be changed to the
          selected word. You may leave the replacement word blank if you do want test-entries to be affected.
        `,
        input: {
          type: "typeahead",
          typeahead: typeahead,
        },
      });
      const response = await modal.open();

      if (undefined === response) {
        if (run) await this.run();
        else this.get_property(prop_name).form_input.undo_value();
        return; // the update has been cancelled, do not proceed
      }

      // if a word was selected then convert word ID to word (text)
      data.correct_word = CN_common.is_integer(response) ? { id: response } : response;
    }

    // determine which test entries will be affected by this change
    let which = "All";
    if ("invalid" == data.aft) {
      which = "invalid" == this.get_property_value("fas") ? "All AFT and REY" : "All AFT";
    } else if ("invalid" == data.fas) {
      which = "invalid" == this.get_property_value("aft") ? "All FAS and REY" : "All FAS";
    }

    // get the message for updated test entries
    data.note = await CN_modal_input.create_and_open({
      title: "Test Entry Note",
      message: `
        ${which} test entries using this word will be re-assigned to the last user that it was assigned to.
        Please provide a note that will be added to these test-entries:
      `,
      input: {
        type: "text",
        get_default: () => 
          `The word "${word}" which is used by this test-entry has been marked as invalid.\n` +
          `Please replace this word with another valid word and re-submit.`,
      },
    });

    if (undefined === data.note) {
      if (run) await this.run();
      else this.get_property(prop_name).form_input.undo_value();
      return; // the update has been cancelled, do not proceed
    }

    // we now re-implement the parent's on_set_property method but with customizations
    try {
      data[prop_name] = this.get_property_value_for_record(prop_name);
      await CN_api.patch(this.get_model().get_view_url(null, "api"), data);
    } catch (error) {
      this.get_property(prop_name).form_input.undo_value();
      if (CN_common.is_uri_error(error, 409)) {
        JSON.parse(error.body).forEach(prop_name => {
          this.get_property(prop_name).element.show_error("Conflicts with existing record", 5000);
        });
      } else {
        if (run) this.run();
        throw error;
      }
    }

    if (run) await this.run();
  }
}
